const CACHE_LIMIT = 3000;
const cache = new Map();
const inflight = new Map();
let creatingOffscreen = null;

async function ensureOffscreen() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
  });
  if (contexts.length) return;
  if (creatingOffscreen) return creatingOffscreen;

  creatingOffscreen = chrome.offscreen
    .createDocument({
      url: "src/offscreen.html",
      reasons: ["WORKERS"],
      justification: "Runs one local ONNX model shared by every tab.",
    })
    .catch((error) => {
      if (!String(error).includes("Only a single offscreen")) throw error;
    })
    .finally(() => {
      creatingOffscreen = null;
    });
  return creatingOffscreen;
}

function remember(key, result) {
  while (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
  cache.set(key, result);
}

async function analyze(message) {
  const key = message.cacheKey || message.url;
  if (cache.has(key)) return { ...cache.get(key), cached: true };
  if (inflight.has(key)) return inflight.get(key);

  const request = (async () => {
    await ensureOffscreen();
    const result = await chrome.runtime.sendMessage({
      target: "offscreen",
      type: "analyze",
      url: message.url,
      cacheKey: message.cacheKey,
    });
    if (result && !result.error) remember(key, result);
    return result;
  })().finally(() => inflight.delete(key));
  inflight.set(key, request);
  return request;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target === "offscreen") return false;
  if (message?.type === "analyze") {
    analyze(message)
      .then(sendResponse)
      .catch((error) => sendResponse({ error: String(error?.message || error) }));
    return true;
  }
  if (message?.type === "prime") {
    ensureOffscreen()
      .then(() =>
        chrome.runtime.sendMessage({
          target: "offscreen",
          type: "prime",
          url: message.url,
          cacheKey: message.cacheKey,
        }),
      )
      .then(sendResponse)
      .catch((error) => sendResponse({ ready: false, error: String(error?.message || error) }));
    return true;
  }
  if (message?.type === "status") {
    ensureOffscreen()
      .then(() => chrome.runtime.sendMessage({ target: "offscreen", type: "status" }))
      .then((status) => sendResponse({ ...status, cached: cache.size }))
      .catch((error) => sendResponse({ ready: false, error: String(error?.message || error) }));
    return true;
  }
  return false;
});
