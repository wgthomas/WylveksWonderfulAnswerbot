/**
 * Claude Web Lab — Express Server
 * Self-contained web GUI for Claude Code.
 * All branding, models, MCP servers, and behavior controlled via config.json.
 */

import express from 'express';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import store from './lib/session-store.js';
import sse from './lib/sse-manager.js';
import runner from './lib/agent-runner.js';
import commands from './lib/slash-commands.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();

app.use(express.json());
app.use(express.static(join(__dirname, 'public')));

// ─── Config ──────────────────────────────────────────────────────

import { readFileSync } from 'fs';
const configPath = join(__dirname, 'config.json');
let config = {};
try { config = JSON.parse(readFileSync(configPath, 'utf-8')); } catch {}

// Defaults
config.name = config.name || 'Claude Assistant';
config.tagline = config.tagline || 'AI-powered search and assistance.';
config.icon = config.icon || '&#9889;';
config.pageTitle = config.pageTitle || config.name;
config.defaultCwd = config.defaultCwd || '/tmp';
config.defaultModel = config.defaultModel || 'claude-sonnet-4-5-20250929';
config.models = config.models || [{ id: 'claude-sonnet-4-5-20250929', label: 'Sonnet 4.5' }];
config.systemPrompt = config.systemPrompt || '';
config.permissionMode = config.permissionMode || 'bypassPermissions';
config.mcpServers = config.mcpServers || {};
config.allowedTools = config.allowedTools || [];
config.disallowedTools = config.disallowedTools || [];
config.thinkingSayings = config.thinkingSayings || ['Thinking...', 'Processing...'];
config.showCostTracker = config.showCostTracker !== false;
config.showModelSelector = config.showModelSelector !== false;
config.showCwdInHeader = config.showCwdInHeader !== false;
config.showSlashCommands = config.showSlashCommands !== false;
config.port = config.port || 3456;
config.host = config.host || '0.0.0.0';

// Expose config to agent-runner
runner.setConfig(config);

// Send safe subset to frontend (no secrets)
app.get('/api/config', (req, res) => {
  res.json({
    name: config.name,
    tagline: config.tagline,
    icon: config.icon,
    pageTitle: config.pageTitle,
    defaultCwd: config.defaultCwd,
    defaultModel: config.defaultModel,
    models: config.models,
    thinkingSayings: config.thinkingSayings,
    showCostTracker: config.showCostTracker,
    showModelSelector: config.showModelSelector,
    showCwdInHeader: config.showCwdInHeader,
    showSlashCommands: config.showSlashCommands
  });
});

// ─── Health ───────────────────────────────────────────────────────

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', uptime: process.uptime() });
});

// ─── Sessions CRUD ────────────────────────────────────────────────

app.get('/api/sessions', (req, res) => {
  res.json(store.list());
});

app.post('/api/sessions', (req, res) => {
  const { name, cwd, model } = req.body;
  if (!cwd) return res.status(400).json({ error: 'cwd is required' });
  const session = store.create({ name, cwd, model });
  res.status(201).json(session);
});

app.delete('/api/sessions/:id', (req, res) => {
  if (runner.isRunning(req.params.id)) {
    runner.interrupt(req.params.id);
  }
  const deleted = store.delete(req.params.id);
  if (!deleted) return res.status(404).json({ error: 'Session not found' });
  res.json({ ok: true });
});

app.get('/api/sessions/:id/history', (req, res) => {
  const session = store.get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  res.json(store.getHistory(req.params.id));
});

// ─── Slash Commands ───────────────────────────────────────────────

app.get('/api/commands', (req, res) => {
  if (!config.showSlashCommands) return res.json([]);
  const cwd = req.query.cwd || null;
  res.json(commands.list(cwd));
});

// ─── Chat ─────────────────────────────────────────────────────────

app.post('/api/chat', (req, res) => {
  const { sessionId, prompt } = req.body;
  if (!sessionId || !prompt) {
    return res.status(400).json({ error: 'sessionId and prompt are required' });
  }

  const session = store.get(sessionId);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  if (session.status === 'running') {
    return res.status(409).json({ error: 'Session is already running' });
  }

  // Expand slash commands
  let finalPrompt = prompt;
  if (config.showSlashCommands) {
    const parsed = commands.parse(prompt);
    if (parsed) {
      const resolved = commands.resolve(parsed.name, parsed.args, session.cwd);
      if (resolved) {
        finalPrompt = resolved.prompt;
        sse.broadcast(sessionId, 'command_expanded', {
          command: parsed.name,
          description: resolved.description
        });
      } else {
        return res.status(400).json({ error: `Unknown command: /${parsed.name}` });
      }
    }
  }

  // Fire and forget — results stream via SSE
  runner.run(sessionId, finalPrompt).catch(err => {
    console.error('[Server] Runner error:', err.message);
  });

  res.status(202).json({ ok: true, sessionId });
});

app.post('/api/chat/:id/stop', (req, res) => {
  const interrupted = runner.interrupt(req.params.id);
  res.json({ ok: true, interrupted });
});

// ─── SSE Stream ───────────────────────────────────────────────────

app.get('/api/chat/:id/sse', (req, res) => {
  const session = store.get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });

  res.write(`event: connected\ndata: ${JSON.stringify({ sessionId: req.params.id })}\n\n`);

  const keepAlive = setInterval(() => {
    res.write(': keepalive\n\n');
  }, 30000);

  sse.add(req.params.id, res);

  req.on('close', () => {
    clearInterval(keepAlive);
  });
});

// ─── Start ────────────────────────────────────────────────────────

app.listen(config.port, config.host, () => {
  console.log(`${config.name} running at http://${config.host}:${config.port}`);
  console.log(`  Local:   http://localhost:${config.port}`);
  console.log(`Sessions: ${store.list().length} loaded from disk`);
});
