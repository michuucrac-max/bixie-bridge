import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

function keyOf(ref) {
  if (!ref || !["discord", "matador"].includes(ref.platform)) {
    throw new TypeError("A resource reference needs platform discord or matador.");
  }
  for (const field of ["server_id", "resource_type", "resource_id"]) {
    if (typeof ref[field] !== "string" || !ref[field].trim()) {
      throw new TypeError(field + " must be a non-empty string.");
    }
  }
  return JSON.stringify([ref.platform, ref.server_id, ref.resource_type, ref.resource_id]);
}

function cloneRef(ref) {
  keyOf(ref);
  return {
    platform: ref.platform,
    server_id: ref.server_id,
    resource_type: ref.resource_type,
    resource_id: ref.resource_id
  };
}

export class IdentityMap {
  constructor(filePath) {
    if (typeof filePath !== "string" || !filePath.trim()) {
      throw new TypeError("An explicit identity-map file path is required.");
    }
    this.filePath = path.resolve(filePath);
    this.entries = new Map();
    this.loaded = false;
  }

  async load() {
    let raw;
    try {
      raw = await readFile(this.filePath, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") {
        this.loaded = true;
        return this;
      }
      throw error;
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw new Error("The Bridge identity map contains invalid JSON; refusing to overwrite it.", { cause: error });
    }
    if (parsed?.version !== 1 || !Array.isArray(parsed.links)) {
      throw new Error("The Bridge identity map has an unsupported format; refusing to overwrite it.");
    }

    const next = new Map();
    for (const item of parsed.links) {
      const source = cloneRef(item.source);
      const target = cloneRef(item.target);
      if (source.platform === target.platform || source.resource_type !== target.resource_type) {
        throw new Error("The Bridge identity map contains an invalid cross-platform link.");
      }
      const sourceKey = keyOf(source);
      const targetKey = keyOf(target);
      if (next.has(sourceKey) || next.has(targetKey)) {
        throw new Error("The Bridge identity map contains duplicate resource links.");
      }
      next.set(sourceKey, { ref: target, updated_at: item.updated_at || null });
      next.set(targetKey, { ref: source, updated_at: item.updated_at || null });
    }
    this.entries = next;
    this.loaded = true;
    return this;
  }

  resolve(ref) {
    this.#assertLoaded();
    const entry = this.entries.get(keyOf(ref));
    return entry ? { ...entry.ref } : null;
  }

  async link(left, right, { updatedAt = new Date().toISOString() } = {}) {
    this.#assertLoaded();
    const source = cloneRef(left);
    const target = cloneRef(right);
    if (source.platform === target.platform) {
      throw new TypeError("An identity link must connect Discord and Matador.");
    }
    if (source.resource_type !== target.resource_type) {
      throw new TypeError("An identity link cannot connect different resource types.");
    }

    const sourceKey = keyOf(source);
    const targetKey = keyOf(target);
    const existingTarget = this.entries.get(sourceKey)?.ref;
    const existingSource = this.entries.get(targetKey)?.ref;
    if (existingTarget && keyOf(existingTarget) !== targetKey) {
      throw new Error("The source resource is already linked to a different destination resource.");
    }
    if (existingSource && keyOf(existingSource) !== sourceKey) {
      throw new Error("The destination resource is already linked to a different source resource.");
    }

    this.entries.set(sourceKey, { ref: target, updated_at: updatedAt });
    this.entries.set(targetKey, { ref: source, updated_at: updatedAt });
    await this.save();
  }

  async unlink(ref) {
    this.#assertLoaded();
    const sourceKey = keyOf(ref);
    const entry = this.entries.get(sourceKey);
    if (!entry) return false;
    this.entries.delete(sourceKey);
    this.entries.delete(keyOf(entry.ref));
    await this.save();
    return true;
  }

  async save() {
    this.#assertLoaded();
    const links = [];
    const seen = new Set();
    for (const [key, value] of this.entries) {
      const reverseKey = keyOf(value.ref);
      const canonical = [key, reverseKey].sort().join("|");
      if (seen.has(canonical)) continue;
      seen.add(canonical);
      links.push({
        source: this.#refFromKey(key),
        target: value.ref,
        updated_at: value.updated_at
      });
    }

    const data = JSON.stringify({ version: 1, links }, null, 2) + "\n";
    const directory = path.dirname(this.filePath);
    await mkdir(directory, { recursive: true });
    const temporary = this.filePath + "." + process.pid + ".tmp";
    try {
      await writeFile(temporary, data, { encoding: "utf8", mode: 0o600 });
      await rename(temporary, this.filePath);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => {});
      throw error;
    }
  }

  #refFromKey(key) {
    const [platform, server_id, resource_type, resource_id] = JSON.parse(key);
    return { platform, server_id, resource_type, resource_id };
  }

  #assertLoaded() {
    if (!this.loaded) throw new Error("Call IdentityMap.load() before using the identity map.");
  }
}
