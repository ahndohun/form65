import assert from "node:assert/strict";
import test from "node:test";
import { createRetryableLoader } from "../extension/src/session-loader.js";

test("concurrent callers share one session attempt", async () => {
  let calls = 0;
  const session = { backend: "webgpu" };
  const load = createRetryableLoader(async () => {
    calls += 1;
    return session;
  });
  const [first, second] = await Promise.all([load(), load()]);
  assert.equal(first, session);
  assert.equal(second, session);
  assert.equal(calls, 1);
  assert.equal(await load(), session);
  assert.equal(calls, 1);
});

test("a rejected session attempt resets and the next call recovers", async () => {
  let calls = 0;
  const load = createRetryableLoader(async () => {
    calls += 1;
    if (calls === 1) throw new Error("one-time failure");
    return { backend: "webgpu" };
  });
  await assert.rejects(load, /one-time failure/);
  assert.deepEqual(await load(), { backend: "webgpu" });
  assert.equal(calls, 2);
});
