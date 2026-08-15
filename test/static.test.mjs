import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "..");
const read = (path) => readFile(join(root, path), "utf8");

test("the manifest asks only for the extension capabilities it uses", async () => {
  const manifest = JSON.parse(await read("extension/manifest.json"));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ["offscreen"]);
  assert.deepEqual(manifest.host_permissions, ["<all_urls>"]);
  assert.equal(manifest.background.type, "module");
  assert.equal(manifest.action, undefined);
});

test("production inference is local WebGPU with one fixed decision line", async () => {
  const [offscreen, content, build] = await Promise.all([
    read("extension/src/offscreen.js"),
    read("extension/src/content.js"),
    read("scripts/build-extension.mjs"),
  ]);
  assert.match(offscreen, /executionProviders:\s*\["webgpu"\]/);
  assert.doesNotMatch(offscreen, /executionProviders:\s*\["wasm"\]/);
  assert.match(content, /const THRESHOLD = 0\.65;/);
  assert.match(build, /460cde260bdb5a476a2b972bbf1471bf9563866da7caabf3b2cfa72950e65aab/);
  assert.match(build, /backend:\s*"webgpu"/);
});

test("production source contains no inference service or localhost endpoint", async () => {
  const sources = await Promise.all(
    ["background.js", "content.js", "offscreen.js", "preprocess.js"].map((name) =>
      read(`extension/src/${name}`),
    ),
  );
  const production = sources.join("\n");
  assert.doesNotMatch(production, /https?:\/\//i);
  assert.doesNotMatch(production, /\blocalhost\b|127\.0\.0\.1/i);
});
