/**
 * Claude Web Lab — Main Application
 * All branding, models, and UI toggles driven by config from server.
 */

const App = {
    currentSession: null,
    sse: null,
    streamBuffer: '',
    streamMsgId: null,
    activeTools: new Map(),
    _thinkTimer: null,
    _commands: [],
    _cmdSelection: -1,
    _config: {},

    // Defaults — overridden by server config
    thinkingSayings: ['Thinking...', 'Processing...'],

    els: {
        sessionList: null, messages: null, emptyState: null,
        promptInput: null, btnSend: null, btnStop: null,
        btnNewSession: null, btnToggleSidebar: null,
        headerSessionName: null, headerCwd: null,
        modelSelect: null, connDot: null, connText: null,
        costSummary: null, inputStatus: null, modalOverlay: null,
    },

    init() {
        this.els.sessionList = document.getElementById('session-list');
        this.els.messages = document.getElementById('messages');
        this.els.emptyState = document.getElementById('empty-state');
        this.els.promptInput = document.getElementById('prompt-input');
        this.els.btnSend = document.getElementById('btn-send');
        this.els.btnStop = document.getElementById('btn-stop');
        this.els.btnNewSession = document.getElementById('btn-new-session');
        this.els.btnToggleSidebar = document.getElementById('btn-toggle-sidebar');
        this.els.headerSessionName = document.getElementById('header-session-name');
        this.els.headerCwd = document.getElementById('header-cwd');
        this.els.modelSelect = document.getElementById('model-select');
        this.els.connDot = document.getElementById('conn-dot');
        this.els.connText = document.getElementById('conn-text');
        this.els.costSummary = document.getElementById('cost-summary');
        this.els.inputStatus = document.getElementById('input-status');
        this.els.modalOverlay = document.getElementById('modal-overlay');

        this.els.btnSend.addEventListener('click', () => this.sendMessage());
        this.els.btnStop.addEventListener('click', () => this.stopMessage());
        this.els.btnNewSession.addEventListener('click', () => this.showModal());
        this.els.btnToggleSidebar.addEventListener('click', () => this.toggleSidebar());
        document.getElementById('sidebar-backdrop').addEventListener('click', () => this.closeSidebar());

        this.els.promptInput.addEventListener('keydown', (e) => {
            const ac = document.getElementById('cmd-autocomplete');
            if (ac && ac.style.display !== 'none') {
                if (e.key === 'ArrowDown') { e.preventDefault(); this._cmdSelection = Math.min(this._cmdSelection + 1, ac.children.length - 1); this._highlightCmd(); return; }
                if (e.key === 'ArrowUp') { e.preventDefault(); this._cmdSelection = Math.max(this._cmdSelection - 1, 0); this._highlightCmd(); return; }
                if ((e.key === 'Enter' || e.key === 'Tab') && this._cmdSelection >= 0) { e.preventDefault(); const item = ac.children[this._cmdSelection]; if (item) this._selectCmd(item.dataset.name); return; }
                if (e.key === 'Escape') { this._hideAutocomplete(); return; }
            }
            if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); this.sendMessage(); }
            if (e.key === 'Escape') { this.stopMessage(); }
        });

        this.els.promptInput.addEventListener('input', () => {
            const el = this.els.promptInput;
            el.style.height = 'auto';
            el.style.height = Math.min(el.scrollHeight, 200) + 'px';
            if (this._config.showSlashCommands) this._checkSlashCommand();
        });

        document.getElementById('modal-cancel').addEventListener('click', () => this.hideModal());
        document.getElementById('modal-create').addEventListener('click', () => this.createSession());
        this.els.modalOverlay.addEventListener('click', (e) => {
            if (e.target === this.els.modalOverlay) this.hideModal();
        });

        this.loadConfig().then(() => this.loadSessions());
    },

    // ─── Config ───────────────────────────────────────────────────

    async loadConfig() {
        try {
            const res = await fetch('/api/config');
            const cfg = await res.json();
            this._config = cfg;
            this.applyBranding(cfg);
        } catch {}
    },

    applyBranding(cfg) {
        // Sidebar title
        const sidebarTitle = document.getElementById('sidebar-title');
        if (sidebarTitle) sidebarTitle.innerHTML = `<span class="cb-logo">//</span> ${CbUtils.escapeHtml(cfg.name || 'Claude Assistant')}`;

        // Page title
        document.title = cfg.pageTitle || cfg.name || 'Claude Assistant';

        // Empty state
        const emptyIcon = document.getElementById('empty-icon');
        if (emptyIcon && cfg.icon) emptyIcon.innerHTML = cfg.icon;

        const emptyTitle = document.getElementById('empty-title');
        if (emptyTitle) emptyTitle.textContent = cfg.name || 'Claude Assistant';

        const emptyTagline = document.getElementById('empty-tagline');
        if (emptyTagline && cfg.tagline) emptyTagline.textContent = cfg.tagline;

        // Models — populate selectors from config
        if (cfg.models && cfg.models.length > 0) {
            const modelHtml = cfg.models.map(m =>
                `<option value="${CbUtils.escapeHtml(m.id)}">${CbUtils.escapeHtml(m.label)}</option>`
            ).join('');
            this.els.modelSelect.innerHTML = modelHtml;
            document.getElementById('modal-model').innerHTML = modelHtml;
        }

        // Thinking sayings
        if (cfg.thinkingSayings && cfg.thinkingSayings.length > 0) {
            this.thinkingSayings = cfg.thinkingSayings;
        }

        // Visibility toggles
        if (!cfg.showCostTracker) {
            document.getElementById('sidebar-footer').style.display = 'none';
        }
        if (!cfg.showModelSelector) {
            this.els.modelSelect.style.display = 'none';
            document.getElementById('modal-model-group').style.display = 'none';
        }
        if (!cfg.showCwdInHeader) {
            document.getElementById('header-cwd').style.display = 'none';
        }

        // Store defaults
        this._defaultCwd = cfg.defaultCwd || '';
        this._defaultModel = cfg.defaultModel || (cfg.models && cfg.models[0]?.id) || 'claude-sonnet-4-5-20250929';
    },

    // ─── Slash Commands ─────────────────────────────────────────

    async loadCommands(cwd) {
        if (!this._config.showSlashCommands) { this._commands = []; return; }
        try {
            const url = cwd ? `/api/commands?cwd=${encodeURIComponent(cwd)}` : '/api/commands';
            const res = await fetch(url);
            this._commands = await res.json();
        } catch { this._commands = []; }
    },

    _checkSlashCommand() {
        const val = this.els.promptInput.value;
        const match = val.match(/^\/([a-zA-Z0-9_-]*)$/);
        if (!match) { this._hideAutocomplete(); return; }
        const partial = match[1].toLowerCase();
        const matches = this._commands.filter(c => c.name.toLowerCase().startsWith(partial));
        if (matches.length === 0) { this._hideAutocomplete(); return; }
        this._showAutocomplete(matches);
    },

    _showAutocomplete(matches) {
        let ac = document.getElementById('cmd-autocomplete');
        if (!ac) {
            ac = document.createElement('div');
            ac.id = 'cmd-autocomplete';
            ac.className = 'cw-cmd-autocomplete';
            this.els.promptInput.parentElement.appendChild(ac);
        }
        ac.style.display = 'block';
        this._cmdSelection = 0;
        ac.innerHTML = matches.map((cmd, i) =>
            `<div class="cw-cmd-item ${i === 0 ? 'selected' : ''}" data-name="${CbUtils.escapeHtml(cmd.name)}" onclick="App._selectCmd('${CbUtils.escapeHtml(cmd.name)}')">
                <span class="cw-cmd-name">/${CbUtils.escapeHtml(cmd.name)}</span>
                <span class="cw-cmd-desc">${CbUtils.escapeHtml(cmd.description)}</span>
                <span class="cw-cmd-source cb-tiny cb-dim">${cmd.source}</span>
            </div>`
        ).join('');
    },

    _hideAutocomplete() {
        const ac = document.getElementById('cmd-autocomplete');
        if (ac) ac.style.display = 'none';
        this._cmdSelection = -1;
    },

    _highlightCmd() {
        const ac = document.getElementById('cmd-autocomplete');
        if (!ac) return;
        Array.from(ac.children).forEach((el, i) => {
            el.classList.toggle('selected', i === this._cmdSelection);
        });
    },

    _selectCmd(name) {
        this.els.promptInput.value = `/${name} `;
        this.els.promptInput.focus();
        this._hideAutocomplete();
    },

    // ─── Sidebar ────────────────────────────────────────────────

    toggleSidebar() {
        const sidebar = document.getElementById('sidebar');
        const backdrop = document.getElementById('sidebar-backdrop');
        sidebar.classList.toggle('open');
        backdrop.classList.toggle('active', sidebar.classList.contains('open'));
    },

    closeSidebar() {
        document.getElementById('sidebar').classList.remove('open');
        document.getElementById('sidebar-backdrop').classList.remove('active');
    },

    // ─── Sessions ─────────────────────────────────────────────────

    async loadSessions() {
        try {
            const res = await fetch('/api/sessions');
            const sessions = await res.json();
            this.renderSessionList(sessions);
        } catch (err) {
            console.error('Failed to load sessions:', err);
        }
    },

    renderSessionList(sessions) {
        sessions.sort((a, b) => new Date(b.lastActiveAt) - new Date(a.lastActiveAt));

        this.els.sessionList.innerHTML = sessions.map(s => {
            const active = s.id === this.currentSession ? 'active' : '';
            const dotClass = s.status === 'running' ? 'cb-dot-info cb-dot-pulse'
                : s.status === 'error' ? 'cb-dot-error' : 'cb-dot-muted';
            const timeAgo = CbUtils.formatTimeAgo(new Date(s.lastActiveAt));

            // Find model label from config
            const modelCfg = (this._config.models || []).find(m => m.id === s.model);
            const modelLabel = modelCfg ? modelCfg.label : (s.model || '').split('-')[1] || 'Claude';

            return `<div class="cw-session-item ${active}" data-id="${s.id}" onclick="App.selectSession('${s.id}')">
                <div class="cw-session-item-header">
                    <div class="cb-dot cb-dot-sm ${dotClass}"></div>
                    <span class="cw-session-item-name">${CbUtils.escapeHtml(s.name)}</span>
                    <button class="cw-session-item-delete" onclick="event.stopPropagation(); App.deleteSession('${s.id}')" title="Delete">&times;</button>
                </div>
                <div class="cw-session-item-meta">
                    <span>${CbUtils.escapeHtml(modelLabel)}</span>
                    <span>${s.messageCount || 0} msgs</span>
                    <span>${timeAgo}</span>
                </div>
            </div>`;
        }).join('');
    },

    async selectSession(id) {
        this.closeSidebar();
        this.disconnectSSE();
        this.currentSession = id;

        try {
            const [sessionsRes, historyRes] = await Promise.all([
                fetch('/api/sessions'),
                fetch(`/api/sessions/${id}/history`)
            ]);

            const sessions = await sessionsRes.json();
            const history = await historyRes.json();
            const session = sessions.find(s => s.id === id);
            if (!session) return;

            this.renderSessionList(sessions);
            this.els.headerSessionName.textContent = session.name;
            this.els.headerCwd.textContent = session.cwd;
            this.els.headerCwd.title = session.cwd;
            this.els.modelSelect.value = session.model;
            this.els.promptInput.disabled = false;
            this.els.btnSend.disabled = false;
            this.updateCost(session);

            this.els.emptyState.style.display = 'none';
            this.els.messages.classList.add('active');
            this.els.messages.innerHTML = '';

            for (const msg of history) {
                if (msg.role === 'user') this.appendUserMessage(msg.content);
                else if (msg.role === 'assistant') this.appendAssistantMessage(msg);
            }

            this.scrollToBottom();
            this.connectSSE(id);
            this.loadCommands(session.cwd);
            this.setRunningState(session.status === 'running');
        } catch (err) {
            console.error('Failed to select session:', err);
        }
    },

    showModal() {
        this.els.modalOverlay.style.display = 'flex';
        document.getElementById('modal-name').value = '';
        document.getElementById('modal-cwd').value = this._defaultCwd || '';
        document.getElementById('modal-model').value = this._defaultModel || '';
        document.getElementById('modal-cwd').focus();
    },

    hideModal() {
        this.els.modalOverlay.style.display = 'none';
    },

    async createSession() {
        const name = document.getElementById('modal-name').value.trim() || 'New Session';
        const cwd = document.getElementById('modal-cwd').value.trim();
        const model = document.getElementById('modal-model').value;

        if (!cwd) { document.getElementById('modal-cwd').focus(); return; }

        try {
            const res = await fetch('/api/sessions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name, cwd, model })
            });
            if (!res.ok) { const err = await res.json(); alert(err.error || 'Failed'); return; }
            const session = await res.json();
            this.hideModal();
            await this.loadSessions();
            this.selectSession(session.id);
        } catch (err) { console.error('Failed to create session:', err); }
    },

    async deleteSession(id) {
        if (!confirm('Delete this session?')) return;
        try {
            await fetch(`/api/sessions/${id}`, { method: 'DELETE' });
            if (this.currentSession === id) {
                this.currentSession = null;
                this.disconnectSSE();
                this.els.messages.classList.remove('active');
                this.els.emptyState.style.display = '';
                this.els.headerSessionName.textContent = 'No session selected';
                this.els.headerCwd.textContent = '';
                this.els.promptInput.disabled = true;
                this.els.btnSend.disabled = true;
            }
            this.loadSessions();
        } catch (err) { console.error('Failed to delete session:', err); }
    },

    // ─── SSE ──────────────────────────────────────────────────────

    connectSSE(sessionId) {
        this.disconnectSSE();
        const es = new EventSource(`/api/chat/${sessionId}/sse`);
        this.sse = es;

        es.addEventListener('connected', () => this.setConnectionStatus(true));
        es.addEventListener('status', (e) => {
            const data = JSON.parse(e.data);
            this.setRunningState(data.status === 'running');
            if (['idle', 'error', 'interrupted'].includes(data.status)) this.finalizeStream();
        });
        es.addEventListener('text_delta', (e) => this.handleTextDelta(JSON.parse(e.data)));
        es.addEventListener('tool_start', (e) => this.handleToolStart(JSON.parse(e.data)));
        es.addEventListener('tool_input_delta', (e) => this.handleToolInputDelta(JSON.parse(e.data)));
        es.addEventListener('tool_complete', (e) => this.handleToolComplete(JSON.parse(e.data)));
        es.addEventListener('assistant_message', (e) => this.handleAssistantMessage(JSON.parse(e.data)));
        es.addEventListener('result', (e) => this.handleResult(JSON.parse(e.data)));
        es.addEventListener('command_expanded', (e) => {
            const data = JSON.parse(e.data);
            this.appendCommandBanner(data.command, data.description);
        });
        es.addEventListener('error', (e) => {
            try { const data = JSON.parse(e.data); this.appendSystemMessage('Error: ' + (data.message || 'Unknown')); } catch {}
        });
        es.onerror = () => this.setConnectionStatus(false);
        es.onopen = () => this.setConnectionStatus(true);
    },

    disconnectSSE() {
        if (this.sse) { this.sse.close(); this.sse = null; }
        this.setConnectionStatus(false);
    },

    // ─── Message Sending ──────────────────────────────────────────

    async sendMessage() {
        const prompt = this.els.promptInput.value.trim();
        if (!prompt || !this.currentSession) return;

        this.els.promptInput.value = '';
        this.els.promptInput.style.height = 'auto';
        this.appendUserMessage(prompt);
        this.showThinking();

        this.streamBuffer = '';
        this.streamMsgId = null;
        this.activeTools.clear();

        try {
            const res = await fetch('/api/chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sessionId: this.currentSession, prompt })
            });
            if (!res.ok) {
                const err = await res.json();
                this.appendSystemMessage('Error: ' + (err.error || 'Failed to send'));
            }
        } catch (err) { this.appendSystemMessage('Error: ' + err.message); }
    },

    async stopMessage() {
        if (!this.currentSession) return;
        try { await fetch(`/api/chat/${this.currentSession}/stop`, { method: 'POST' }); }
        catch (err) { console.error('Failed to stop:', err); }
    },

    // ─── Stream Handlers ──────────────────────────────────────────

    handleTextDelta(data) {
        this.hideThinking();
        this.streamBuffer += data.text;
        let el = document.getElementById('stream-msg');
        if (!el) {
            el = document.createElement('div');
            el.id = 'stream-msg';
            el.className = 'cw-msg cw-msg-assistant cw-msg-streaming';
            el.innerHTML = `<div class="cw-msg-label">Claude</div><div class="cw-msg-content"></div>`;
            this.els.messages.appendChild(el);
        }
        el.querySelector('.cw-msg-content').innerHTML = ChatRenderer.renderMarkdown(this.streamBuffer);
        this.scrollToBottom();
    },

    handleToolStart(data) {
        this.hideThinking();
        this.activeTools.set(data.toolCallId, { tool: data.tool, input: '' });
        let el = document.getElementById('stream-msg');
        if (!el) {
            el = document.createElement('div');
            el.id = 'stream-msg';
            el.className = 'cw-msg cw-msg-assistant cw-msg-streaming';
            el.innerHTML = `<div class="cw-msg-label">Claude</div><div class="cw-msg-content"></div>`;
            this.els.messages.appendChild(el);
        }
        el.insertAdjacentHTML('beforeend', ChatRenderer.renderToolCard({ id: data.toolCallId, tool: data.tool, running: true }));
        this.scrollToBottom();
    },

    handleToolInputDelta(data) {
        const entry = this.activeTools.get(data.toolCallId);
        if (entry) entry.input += data.partial_json;
    },

    handleToolComplete(data) {
        const toolEl = document.getElementById(`tool-${data.toolCallId}`);
        if (!toolEl) return;
        const entry = this.activeTools.get(data.toolCallId);
        let inputObj = null;
        if (entry && entry.input) { try { inputObj = JSON.parse(entry.input); } catch {} }
        toolEl.outerHTML = ChatRenderer.renderToolCard({
            id: data.toolCallId, tool: entry?.tool || 'Tool',
            input: inputObj, output: data.output,
            running: false, isError: data.is_error
        });
        this.activeTools.delete(data.toolCallId);
    },

    handleAssistantMessage(data) {
        const el = document.getElementById('stream-msg');
        if (el) { el.classList.remove('cw-msg-streaming'); el.removeAttribute('id'); }
        this.streamBuffer = '';
    },

    handleResult(data) {
        this.hideThinking();
        this.finalizeStream();
        this.els.messages.insertAdjacentHTML('beforeend', ChatRenderer.renderResult(data));
        if (data.sessionTotals && this._config.showCostTracker) {
            this.els.costSummary.innerHTML = `<span class="cb-dim">Session: $${data.sessionTotals.cost.toFixed(4)}</span>`;
        }
        this.scrollToBottom();
        this.loadSessions();
    },

    finalizeStream() {
        const el = document.getElementById('stream-msg');
        if (el) { el.classList.remove('cw-msg-streaming'); el.removeAttribute('id'); }
        this.streamBuffer = '';
        this.streamMsgId = null;
    },

    // ─── Thinking ──────────────────────────────────────────────────

    showThinking() {
        this.hideThinking();
        const div = document.createElement('div');
        div.id = 'cw-thinking';
        div.className = 'cw-thinking';
        const saying = this.thinkingSayings[Math.floor(Math.random() * this.thinkingSayings.length)];
        div.innerHTML = `<span class="cw-thinking-star">&#10038;</span><span class="cw-thinking-text">${CbUtils.escapeHtml(saying)}</span>`;
        this.els.messages.appendChild(div);
        this.scrollToBottom();
        this._thinkTimer = setInterval(() => {
            const el = document.getElementById('cw-thinking');
            if (!el) { clearInterval(this._thinkTimer); return; }
            const textEl = el.querySelector('.cw-thinking-text');
            if (textEl) textEl.textContent = this.thinkingSayings[Math.floor(Math.random() * this.thinkingSayings.length)];
        }, 3000);
    },

    hideThinking() {
        if (this._thinkTimer) { clearInterval(this._thinkTimer); this._thinkTimer = null; }
        const el = document.getElementById('cw-thinking');
        if (el) el.remove();
    },

    // ─── DOM Helpers ──────────────────────────────────────────────

    appendUserMessage(text) {
        const div = document.createElement('div');
        div.className = 'cw-msg cw-msg-user';
        div.innerHTML = `<div class="cw-msg-label">You</div><div class="cw-msg-content">${ChatRenderer.renderMarkdown(text)}</div>`;
        this.els.messages.appendChild(div);
    },

    appendAssistantMessage(msg) {
        const div = document.createElement('div');
        div.className = 'cw-msg cw-msg-assistant';
        let html = '<div class="cw-msg-label">Claude</div>';
        const textParts = (msg.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
        if (textParts) html += `<div class="cw-msg-content">${ChatRenderer.renderMarkdown(textParts)}</div>`;
        for (const tc of (msg.toolCalls || [])) {
            html += ChatRenderer.renderToolCard({ id: tc.id, tool: tc.tool, input: tc.input, running: false });
        }
        div.innerHTML = html;
        this.els.messages.appendChild(div);
    },

    appendCommandBanner(command, description) {
        const div = document.createElement('div');
        div.className = 'cw-cmd-banner';
        div.innerHTML = `<span class="cw-cmd-banner-slash">/${CbUtils.escapeHtml(command)}</span> <span class="cb-dim">${CbUtils.escapeHtml(description)}</span>`;
        this.els.messages.appendChild(div);
        this.scrollToBottom();
    },

    appendSystemMessage(text) {
        const div = document.createElement('div');
        div.className = 'cw-result error';
        div.innerHTML = `<span>${CbUtils.escapeHtml(text)}</span>`;
        this.els.messages.appendChild(div);
        this.scrollToBottom();
    },

    scrollToBottom() {
        const chat = document.getElementById('chat-area');
        requestAnimationFrame(() => { chat.scrollTop = chat.scrollHeight; });
    },

    setConnectionStatus(connected) {
        this.els.connDot.className = `cb-dot cb-dot-sm ${connected ? 'cb-dot-success cb-dot-pulse' : 'cb-dot-muted'}`;
        this.els.connText.textContent = connected ? 'Connected' : 'Disconnected';
    },

    setRunningState(running) {
        this.els.btnSend.style.display = running ? 'none' : '';
        this.els.btnStop.style.display = running ? '' : 'none';
        this.els.promptInput.disabled = running;
        this.els.inputStatus.textContent = running ? 'Claude is working...' : '';
    },

    updateCost(session) {
        if (!this._config.showCostTracker) return;
        const cost = session.totalCost || 0;
        this.els.costSummary.innerHTML = `<span class="cb-dim">Session: $${cost.toFixed(4)}</span>`;
    }
};

document.addEventListener('DOMContentLoaded', () => App.init());
