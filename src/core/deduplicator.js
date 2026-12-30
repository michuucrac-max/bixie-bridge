export class EventDeduplicator {
  constructor({ ttlMs = 10 * 60 * 1000, maxEntries = 20_000 } = {}) {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new TypeError("ttlMs must be positive.");
    if (!Number.isInteger(maxEntries) || maxEntries < 1) throw new TypeError("maxEntries must be a positive integer.");
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.seen = new Map();
  }

  hasOrRemember(eventId, now = Date.now()) {
    if (typeof eventId !== "string" || !eventId.trim()) {
      throw new TypeError("eventId must be a non-empty string.");
    }
    this.#purge(now);
    const key = eventId.trim();
    const expiresAt = this.seen.get(key);
    if (expiresAt && expiresAt > now) return true;

    this.seen.delete(key);
    this.seen.set(key, now + this.ttlMs);
    while (this.seen.size > this.maxEntries) {
      const oldest = this.seen.keys().next().value;
      if (oldest === undefined) break;
      this.seen.delete(oldest);
    }
    return false;
  }

  #purge(now) {
    for (const [key, expiresAt] of this.seen) {
      if (expiresAt > now) continue;
      this.seen.delete(key);
    }
  }

  forget(eventId) {
    if (typeof eventId !== "string" || !eventId.trim()) {
      throw new TypeError("eventId must be a non-empty string.");
    }
    return this.seen.delete(eventId.trim());
  }

  clear() {
    this.seen.clear();
  }
}
