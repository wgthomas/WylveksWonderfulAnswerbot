/**
 * Session Store
 * In-memory session management with debounced JSON persistence.
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { v4 as uuid } from 'uuid';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_FILE = join(__dirname, '..', 'data', 'sessions.json');

class SessionStore {
  constructor() {
    /** @type {Map<string, object>} */
    this.sessions = new Map();
    this._saveTimer = null;
    this._load();
  }

  _load() {
    try {
      if (existsSync(DATA_FILE)) {
        const raw = readFileSync(DATA_FILE, 'utf-8');
        const arr = JSON.parse(raw);
        for (const s of arr) {
          s.messages = s.messages || [];
          this.sessions.set(s.id, s);
        }
      }
    } catch {}
  }

  _scheduleSave() {
    if (this._saveTimer) return;
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this._save();
    }, 5000);
  }

  _save() {
    try {
      const arr = Array.from(this.sessions.values()).map(s => ({
        ...s,
        messages: []
      }));
      writeFileSync(DATA_FILE, JSON.stringify(arr, null, 2));
    } catch (err) {
      console.error('[SessionStore] Save error:', err.message);
    }
  }

  create({ name, cwd, model }) {
    const session = {
      id: uuid(),
      name: name || 'New Session',
      cwd: cwd || process.cwd(),
      model: model || 'claude-sonnet-4-5-20250929',
      sdkSessionId: null,
      messages: [],
      status: 'idle',
      totalCost: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      createdAt: new Date().toISOString(),
      lastActiveAt: new Date().toISOString()
    };
    this.sessions.set(session.id, session);
    this._scheduleSave();
    return session;
  }

  get(id) {
    return this.sessions.get(id) || null;
  }

  list() {
    return Array.from(this.sessions.values()).map(s => ({
      id: s.id,
      name: s.name,
      cwd: s.cwd,
      model: s.model,
      status: s.status,
      totalCost: s.totalCost,
      totalInputTokens: s.totalInputTokens,
      totalOutputTokens: s.totalOutputTokens,
      messageCount: s.messages.length,
      createdAt: s.createdAt,
      lastActiveAt: s.lastActiveAt
    }));
  }

  update(id, updates) {
    const session = this.sessions.get(id);
    if (!session) return null;
    Object.assign(session, updates);
    session.lastActiveAt = new Date().toISOString();
    this._scheduleSave();
    return session;
  }

  addMessage(id, message) {
    const session = this.sessions.get(id);
    if (!session) return;
    session.messages.push(message);
    session.lastActiveAt = new Date().toISOString();
  }

  getHistory(id) {
    const session = this.sessions.get(id);
    return session ? session.messages : [];
  }

  delete(id) {
    const deleted = this.sessions.delete(id);
    if (deleted) this._scheduleSave();
    return deleted;
  }
}

export default new SessionStore();
