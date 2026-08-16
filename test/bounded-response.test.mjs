import assert from "node:assert/strict";
import test from "node:test";
import { responseBlobWithin } from "../extension/src/bounded-response.js";

test("content length rejects an oversized prime before body materialization", async () => {
  let cancelled = false;
  const response = new Response(new ReadableStream({ cancel: () => (cancelled = true) }), {
    headers: { "content-length": "9", "content-type": "image/jpeg" },
  });
  await assert.rejects(() => responseBlobWithin(response, 8), /prime byte limit/);
  assert.equal(cancelled, true);
});

test("streaming rejects a body that crosses the byte limit", async () => {
  const response = new Response(new Uint8Array([1, 2, 3, 4]), {
    headers: { "content-type": "image/png" },
  });
  await assert.rejects(() => responseBlobWithin(response, 3), /prime byte limit/);
});

test("a bounded response preserves its bytes and media type", async () => {
  const response = new Response(new Uint8Array([1, 2, 3, 4]), {
    headers: { "content-type": "image/png" },
  });
  const blob = await responseBlobWithin(response, 4);
  assert.equal(blob.size, 4);
  assert.equal(blob.type, "image/png");
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [1, 2, 3, 4]);
});
