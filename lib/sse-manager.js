/**
 * SSE Connection Manager
 * Tracks Express response objects per session and broadcasts events.
 */

class SSEManager {
  constructor() {
    /** @type {Map<string, Set<import('express').Response>>} */
    this.clients = new Map();
  }

  add(sessionId, res) {
    if (!this.clients.has(sessionId)) {
      this.clients.set(sessionId, new Set());
    }
    this.clients.get(sessionId).add(res);

    res.on('close', () => {
      const set = this.clients.get(sessionId);
      if (set) {
        set.delete(res);
        if (set.size === 0) this.clients.delete(sessionId);
      }
    });
  }

  broadcast(sessionId, event, data) {
    const set = this.clients.get(sessionId);
    if (!set || set.size === 0) return;

    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of set) {
      try {
        res.write(payload);
      } catch {
        set.delete(res);
      }
    }
  }

  hasClients(sessionId) {
    const set = this.clients.get(sessionId);
    return set ? set.size > 0 : false;
  }
}

export default new SSEManager();
