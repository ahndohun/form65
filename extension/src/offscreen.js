import * as ort from "../vendor/ort.webgpu.bundle.min.mjs";
import { CROP, normalizedCHW, officialView } from "./preprocess.js";

ort.env.wasm.wasmPaths = chrome.runtime.getURL("vendor/");
ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;
ort.env.logLevel = "error";

let session = null;
let backend = "loading";
let loading = null;

async function loadModel() {
  if (session) return session;
  if (loading) return loading;
  loading = (async () => {
    const response = await fetch(chrome.runtime.getURL("model/model.onnx"));
    if (!response.ok) throw new Error(`model ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    session = await ort.InferenceSession.create(bytes, {
      executionProviders: ["webgpu"],
      graphOptimizationLevel: "all",
    });
    backend = "webgpu";
    return session;
  })();
  return loading;
}

async function fetchBitmap(url) {
  const response = await fetch(url, { credentials: "omit", cache: "force-cache" });
  if (!response.ok) throw new Error(`image ${response.status}`);
  const blob = await response.blob();
  if (blob.type && !blob.type.startsWith("image/")) throw new Error("not an image");
  return createImageBitmap(blob, {
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
  });
}

const sigmoid = (value) => 1 / (1 + Math.exp(-value));

async function analyze(url) {
  const started = performance.now();
  const [model, bitmap] = await Promise.all([loadModel(), fetchBitmap(url)]);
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
    return {
      score,
      backend,
      ms: Math.round(performance.now() - started),
    };
  } finally {
    bitmap.close();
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
        job.respond(await analyze(job.url));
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
      .then(() => sendResponse({ ready: true, backend }))
      .catch((error) => sendResponse({ ready: false, error: String(error?.message || error) }));
    return true;
  }
  if (message.type === "analyze") {
    queue.push({ url: message.url, respond: sendResponse });
    pump();
    return true;
  }
  return false;
});
