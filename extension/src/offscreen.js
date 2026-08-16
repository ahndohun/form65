import * as ort from "../vendor/ort.webgpu.bundle.min.mjs";
import { BYTE_LIMITS, ByteLru } from "./byte-lru.js";
import { responseBlobWithin } from "./bounded-response.js";
import { CROP, normalizedCHW, officialView } from "./preprocess.js";
import { createRetryableLoader } from "./session-loader.js";

ort.env.wasm.wasmPaths = chrome.runtime.getURL("vendor/");
ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;
ort.env.logLevel = "error";

let backend = "loading";
const primed = new ByteLru();
const PRIME_CONCURRENCY = 6;
let primeActive = 0;
const primeInflight = new Map();

const loadModel = createRetryableLoader(async () => {
  const response = await fetch(chrome.runtime.getURL("model/model.onnx"));
  if (!response.ok) throw new Error(`model ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const session = await ort.InferenceSession.create(bytes, {
    executionProviders: ["webgpu"],
    graphOptimizationLevel: "all",
  });
  backend = "webgpu";
  return session;
});

async function fetchBlob(url, cache = "force-cache", maxBytes = Infinity) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(url, {
      credentials: "omit",
      cache,
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`image ${response.status}`);
    const blob = Number.isFinite(maxBytes)
      ? await responseBlobWithin(response, maxBytes)
      : await response.blob();
    if (blob.type && !blob.type.startsWith("image/")) throw new Error("not an image");
    return blob;
  } finally {
    clearTimeout(timeout);
  }
}

const sigmoid = (value) => 1 / (1 + Math.exp(-value));

async function analyze(url, cacheKey) {
  const started = performance.now();
  const stored = primed.peek(cacheKey);
  const source = stored ? "primed" : "direct";
  const [model, blob] = await Promise.all([
    loadModel(),
    stored ? Promise.resolve(stored) : fetchBlob(url),
  ]);
  const bitmap = await createImageBitmap(blob, {
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
  });
  try {
    if (bitmap.width < 96 || bitmap.height < 96) throw new Error("too small");
    const input = new ort.Tensor("float32", normalizedCHW(officialView(bitmap)), [
      1,
      3,
      CROP,
      CROP,
    ]);
    const outputs = await model.run({ [model.inputNames[0]]: input });
    const outputName = model.outputNames.includes("logit") ? "logit" : model.outputNames[0];
    const score = sigmoid(Number(outputs[outputName].data[0]));
    if (!Number.isFinite(score)) throw new Error("non-finite score");
    if (stored) primed.consume(cacheKey);
    return {
      score,
      backend,
      source,
      ms: Math.round(performance.now() - started),
    };
  } finally {
    bitmap.close();
  }
}

async function prime(url, cacheKey) {
  try {
    let request = primeInflight.get(url);
    if (!request) {
      if (primeActive >= PRIME_CONCURRENCY) return { ready: false, skipped: "busy" };
      primeActive += 1;
      request = fetchBlob(url, "no-store", BYTE_LIMITS.maxItemBytes).finally(() => {
        primeActive -= 1;
        primeInflight.delete(url);
      });
      primeInflight.set(url, request);
    }
    const blob = await request;
    return { ready: primed.set(cacheKey, blob), bytes: blob.size };
  } catch (error) {
    return { ready: false, error: String(error?.message || error) };
  }
}

const queue = [];
let running = false;

async function pump() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const job = queue.shift();
      try {
        job.respond(await analyze(job.url, job.cacheKey));
      } catch (error) {
        job.respond({ error: String(error?.message || error) });
      }
    }
  } finally {
    running = false;
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== "offscreen") return false;
  if (message.type === "status") {
    loadModel()
      .then(() => sendResponse({ ready: true, backend, primed: primed.snapshot() }))
      .catch((error) => sendResponse({ ready: false, error: String(error?.message || error) }));
    return true;
  }
  if (message.type === "prime") {
    prime(message.url, message.cacheKey).then(sendResponse);
    return true;
  }
  if (message.type === "analyze") {
    queue.push({ url: message.url, cacheKey: message.cacheKey, respond: sendResponse });
    pump();
    return true;
  }
  return false;
});
