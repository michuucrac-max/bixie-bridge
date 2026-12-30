/**
 * Bounded priority queues, isolated by destination server.
 * Each server runs one task at a time; work for other servers can proceed.
 */
export class KeyedTaskQueue {
  constructor({ minIntervalMs = 0, maxPendingPerKey = 500, maxPendingTotal = 10000 } = {}) {
    if (!Number.isFinite(minIntervalMs) || minIntervalMs < 0) throw new TypeError("minIntervalMs must be non-negative.");
    if (!Number.isInteger(maxPendingPerKey) || maxPendingPerKey < 1) throw new TypeError("maxPendingPerKey must be positive.");
    if (!Number.isInteger(maxPendingTotal) || maxPendingTotal < 1) throw new TypeError("maxPendingTotal must be positive.");
    this.minIntervalMs = minIntervalMs; this.maxPendingPerKey = maxPendingPerKey; this.maxPendingTotal = maxPendingTotal;
    this.states = new Map(); this.totalPending = 0; this.totalQueued = 0; this.sequence = 0; this.closed = false;
  }
  run(key, task, { priority = 0 } = {}) {
    const serverKey = String(key ?? "").trim();
    if (!serverKey) return Promise.reject(new TypeError("A non-empty server queue key is required."));
    if (typeof task !== "function") return Promise.reject(new TypeError("Queued task must be a function."));
    if (!Number.isFinite(priority)) return Promise.reject(new TypeError("priority must be finite."));
    if (this.closed) return Promise.reject(new Error("The task queue is closed."));
    let state = this.states.get(serverKey);
    if (!state) {
      state = { pending: [], active: false, scheduled: false, timer: null, lastStartedAt: 0 };
      this.states.set(serverKey, state);
    }
    if (state.pending.length >= this.maxPendingPerKey || this.totalQueued >= this.maxPendingTotal) {
      return Promise.reject(new Error("The Bixie Bridge task queue is full."));
    }
    return new Promise((resolve, reject) => {
      state.pending.push({ task, priority, sequence: this.sequence++, resolve, reject });
      state.pending.sort((a, b) => b.priority - a.priority || a.sequence - b.sequence);
      this.totalPending += 1; this.totalQueued += 1; this._drain(serverKey, state);
    });
  }
  enqueue(key, task, options) { return this.run(key, task, options); }
  _drain(key, state) {
    if (this.closed || state.active || state.scheduled || !state.pending.length) return;
    state.scheduled = true;
    const delay = Math.max(0, this.minIntervalMs - (Date.now() - state.lastStartedAt));
    const start = () => {
      state.timer = null; state.scheduled = false;
      if (this.closed) return;
      const item = state.pending.shift();
      if (item) this.totalQueued = Math.max(0, this.totalQueued - 1);
      if (!item) { if (!state.active) this.states.delete(key); return; }
      state.active = true; state.lastStartedAt = Date.now();
      Promise.resolve().then(item.task).then(item.resolve, item.reject).finally(() => {
        state.active = false; this.totalPending = Math.max(0, this.totalPending - 1);
        if (!state.pending.length) this.states.delete(key); else this._drain(key, state);
      });
    };
    if (delay > 0) state.timer = setTimeout(start, delay); else queueMicrotask(start);
  }
  snapshot() {
    const servers = {}; let active = 0; let queued = 0;
    for (const [key, state] of this.states) {
      const running = Number(state.active);
      servers[key] = { running: Boolean(running), queued: state.pending.length };
      active += running; queued += state.pending.length;
    }
    return { closed: this.closed, active, queued, totalPending: this.totalPending, servers };
  }
  close({ rejectPending = true } = {}) {
    if (this.closed) return;
    this.closed = true;
    for (const [key, state] of this.states) {
      if (state.timer) clearTimeout(state.timer);
      state.timer = null; state.scheduled = false;
      if (rejectPending) {
        for (const item of state.pending.splice(0)) {
          this.totalPending = Math.max(0, this.totalPending - 1);
          this.totalQueued = Math.max(0, this.totalQueued - 1);
          item.reject(new Error("The task queue was closed before the task started."));
        }
      }
      if (!state.active && !state.pending.length) this.states.delete(key);
    }
  }
}
