/** A small subset of discord.js Collection used by the compatibility facade. */
export class Collection extends Map {
  find(predicate) {
    for (const [key, value] of this) {
      if (predicate(value, key, this)) return value;
    }
    return undefined;
  }

  filter(predicate) {
    const result = new Collection();
    for (const [key, value] of this) {
      if (predicate(value, key, this)) result.set(key, value);
    }
    return result;
  }

  map(mapper) {
    const result = [];
    for (const [key, value] of this) result.push(mapper(value, key, this));
    return result;
  }

  first(amount) {
    if (amount === undefined) return this.values().next().value;
    const count = Math.max(0, Number(amount) || 0);
    return [...this.values()].slice(0, count);
  }

  partition(predicate) {
    const matched = new Collection();
    const unmatched = new Collection();
    for (const [key, value] of this) {
      (predicate(value, key, this) ? matched : unmatched).set(key, value);
    }
    return [matched, unmatched];
  }

  difference(other) {
    const result = new Collection();
    for (const [key, value] of this) if (!other?.has?.(key)) result.set(key, value);
    return result;
  }

  toJSON() {
    return [...this.values()];
  }
}
