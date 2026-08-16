import assert from "node:assert/strict";
import test from "node:test";
import { BYTE_LIMITS, ByteLru } from "../extension/src/byte-lru.js";

const value = (size) => ({ size });

test("byte priming has fixed item, total byte, and count limits", () => {
  assert.deepEqual(BYTE_LIMITS, {
    maxItemBytes: 8 * 1024 * 1024,
    maxBytes: 128 * 1024 * 1024,
    maxItems: 256,
  });
});

test("oversize values are rejected", () => {
  const cache = new ByteLru();
  assert.equal(cache.set("large", value(BYTE_LIMITS.maxItemBytes + 1)), false);
  assert.equal(cache.snapshot().retainedBytes, 0);
  assert.equal(cache.snapshot().rejectedOversize, 1);
});

test("byte pressure evicts the least recently used value", () => {
  const cache = new ByteLru({ maxItemBytes: 8, maxBytes: 12, maxItems: 10 });
  assert.equal(cache.set("one", value(5)), true);
  assert.equal(cache.set("two", value(5)), true);
  assert.equal(cache.peek("one").size, 5);
  assert.equal(cache.set("three", value(5)), true);
  assert.equal(cache.peek("two"), null);
  assert.equal(cache.peek("one").size, 5);
  assert.equal(cache.snapshot().retainedBytes, 10);
  assert.equal(cache.snapshot().evictions, 1);
});

test("count pressure and successful analysis consumption are independent", () => {
  const cache = new ByteLru({ maxItemBytes: 8, maxBytes: 100, maxItems: 2 });
  cache.set("one", value(5));
  cache.set("two", value(5));
  cache.set("three", value(5));
  assert.equal(cache.peek("one"), null);
  assert.equal(cache.snapshot().consumed, 0);
  assert.equal(cache.consume("two").size, 5);
  assert.equal(cache.snapshot().retainedBytes, 5);
  assert.equal(cache.snapshot().evictions, 1);
  assert.equal(cache.snapshot().consumed, 1);
});
