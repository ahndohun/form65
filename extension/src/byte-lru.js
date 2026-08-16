export const BYTE_LIMITS = Object.freeze({
  maxItemBytes: 8 * 1024 * 1024,
  maxBytes: 128 * 1024 * 1024,
  maxItems: 256,
});

export class ByteLru {
  constructor(limits = BYTE_LIMITS) {
    this.limits = limits;
    this.entries = new Map();
    this.retainedBytes = 0;
    this.evictions = 0;
    this.consumed = 0;
    this.rejectedOversize = 0;
  }

  set(key, value) {
    const size = Number(value?.size);
    if (!Number.isSafeInteger(size) || size < 0) throw new TypeError("invalid byte value");
    if (size > this.limits.maxItemBytes) {
      this.rejectedOversize += 1;
      return false;
    }
    this.delete(key);
    this.entries.set(key, { value, size });
    this.retainedBytes += size;
    while (
      this.entries.size > this.limits.maxItems ||
      this.retainedBytes > this.limits.maxBytes
    ) {
      const oldestKey = this.entries.keys().next().value;
      const oldest = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      this.retainedBytes -= oldest.size;
      this.evictions += 1;
    }
    return this.entries.has(key);
  }

  peek(key) {
    const entry = this.entries.get(key);
    if (!entry) return null;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  consume(key) {
    const entry = this.entries.get(key);
    if (!entry) return null;
    this.entries.delete(key);
    this.retainedBytes -= entry.size;
    this.consumed += 1;
    return entry.value;
  }

  delete(key) {
    const entry = this.entries.get(key);
    if (!entry) return false;
    this.entries.delete(key);
    this.retainedBytes -= entry.size;
    return true;
  }

  snapshot() {
    return {
      entries: this.entries.size,
      retainedBytes: this.retainedBytes,
      evictions: this.evictions,
      consumed: this.consumed,
      rejectedOversize: this.rejectedOversize,
      limits: this.limits,
    };
  }
}
