import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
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
  assert.equal(manifest.content_scripts[0].all_frames, true);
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
  assert.match(offscreen, /chrome\.runtime\.getURL\("model\/model\.onnx"\)/);
  assert.match(content, /const THRESHOLD = 0\.65;/);
  assert.match(content, /result\.score >= THRESHOLD/);
  assert.match(content, /badge\.textContent = `AI \$\{percent\}%`/);
  assert.match(build, /460cde260bdb5a476a2b972bbf1471bf9563866da7caabf3b2cfa72950e65aab/);
  assert.match(build, /backend:\s*"webgpu"/);
});

test("production source contains no inference service or localhost endpoint", async () => {
  const sourceNames = (await readdir(join(root, "extension", "src"))).filter((name) =>
    name.endsWith(".js"),
  );
  const sources = await Promise.all(sourceNames.map((name) => read(`extension/src/${name}`)));
  const production = sources.join("\n");
  assert.doesNotMatch(production, /https?:\/\//i);
  assert.doesNotMatch(production, /\blocalhost\b|127\.0\.0\.1/i);
  assert.doesNotMatch(
    production,
    /\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|sendBeacon|method\s*:\s*["'](?:POST|PUT|PATCH)["']/i,
  );
});

test("ordinary and dynamic images are discovered with reversible presentation", async () => {
  const content = await read("extension/src/content.js");
  assert.match(content, /new IntersectionObserver/);
  assert.match(content, /new MutationObserver/);
  assert.match(content, /querySelectorAll\?\.\("img"\)/);
  assert.match(content, /image\.classList\.toggle\("form65-blurred", flagged\)/);
  assert.match(content, /image\.classList\.toggle\("form65-revealed"\)/);
  assert.match(content, /function clearPresentation\(image\)/);
  assert.match(content, /delete image\.dataset\.form65Score;/);
});

test("image and model failures have bounded correctness recovery", async () => {
  const [content, offscreen, loader] = await Promise.all([
    read("extension/src/content.js"),
    read("extension/src/offscreen.js"),
    read("extension/src/session-loader.js"),
  ]);
  assert.match(content, /const RETRY_DELAYS = \[250, 1000\];/);
  assert.match(content, /cacheKey = `\$\{pageId\}:\$\{\+\+requestSequence\}`/);
  assert.match(content, /state\?\.cacheKey === job\.cacheKey/);
  assert.match(offscreen, /createRetryableLoader/);
  assert.match(loader, /if \(loading === attempt\) loading = null;/);
  assert.match(offscreen, /setTimeout\(\(\) => controller\.abort\(\), 5000\)/);
});

test("far HTTP images are byte-primed without changing the model path", async () => {
  const [content, offscreen, boundedResponse] = await Promise.all([
    read("extension/src/content.js"),
    read("extension/src/offscreen.js"),
    read("extension/src/bounded-response.js"),
  ]);
  assert.match(content, /outsideAnalysisMargin\(image\)/);
  assert.match(content, /sendMessage\(\{ type: "prime", url, cacheKey \}\)/);
  assert.match(offscreen, /const primed = new ByteLru\(\);/);
  assert.match(offscreen, /const PRIME_CONCURRENCY = 6;/);
  assert.match(offscreen, /if \(primeActive >= PRIME_CONCURRENCY\)/);
  assert.match(offscreen, /const primeInflight = new Map\(\);/);
  assert.match(boundedResponse, /response\.body\.getReader\(\)/);
  assert.match(boundedResponse, /received > maxBytes/);
  assert.match(offscreen, /const source = stored \? "primed" : "direct";/);
  assert.match(offscreen, /const stored = primed\.peek\(cacheKey\);/);
  assert.match(offscreen, /if \(stored\) primed\.consume\(cacheKey\);/);
  assert.match(offscreen, /fetchBlob\(url, "no-store", BYTE_LIMITS\.maxItemBytes\)/);
});
