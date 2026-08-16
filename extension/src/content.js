const THRESHOLD = 0.65;
const MINIMUM_SIZE = 96;
const OBSERVER_MARGIN = 256;
const RETRY_DELAYS = [250, 1000];
const pageId = [...crypto.getRandomValues(new Uint32Array(4))]
  .map((value) => value.toString(16).padStart(8, "0"))
  .join("");
const seen = new WeakMap();
const sources = new WeakMap();
const badges = new Map();
const pending = [];
let active = 0;
let layer = null;
let requestSequence = 0;

function ensureLayer() {
  if (layer?.isConnected) return layer;
  layer = document.createElement("div");
  layer.className = "form65-layer";
  document.documentElement.appendChild(layer);
  return layer;
}

function position(image, badge) {
  const rectangle = image.getBoundingClientRect();
  const hidden =
    rectangle.width < 1 ||
    rectangle.height < 1 ||
    rectangle.bottom < 0 ||
    rectangle.right < 0 ||
    rectangle.top > innerHeight ||
    rectangle.left > innerWidth;
  badge.hidden = hidden;
  if (!hidden) {
    badge.style.transform = `translate(${Math.round(rectangle.left + 7)}px, ${Math.round(
      rectangle.top + 7,
    )}px)`;
  }
}

function render(image, result) {
  let badge = badges.get(image);
  if (!badge) {
    badge = document.createElement("button");
    badge.type = "button";
    badge.className = "form65-badge";
    badge.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      image.classList.toggle("form65-revealed");
    });
    ensureLayer().appendChild(badge);
    badges.set(image, badge);
  }

  const flagged = result.score >= THRESHOLD;
  const percent = Math.round(result.score * 100);
  badge.textContent = `AI ${percent}%`;
  badge.classList.toggle("form65-flagged", flagged);
  badge.title = flagged
    ? `${percent}% AI confidence. Click to reveal.`
    : `${percent}% AI confidence.`;
  badge.setAttribute("aria-label", badge.title);
  image.dataset.form65Score = String(result.score);
  image.dataset.form65Backend = result.backend || "unknown";
  image.dataset.form65Source = result.source || "direct";
  image.classList.toggle("form65-blurred", flagged);
  position(image, badge);
}

function clearPresentation(image) {
  const badge = badges.get(image);
  if (badge) {
    badge.remove();
    badges.delete(image);
  }
  delete image.dataset.form65Score;
  delete image.dataset.form65Backend;
  delete image.dataset.form65Source;
  image.classList.remove("form65-blurred", "form65-revealed");
}

function imageUrl(image) {
  const value = image.currentSrc || image.src;
  if (!value) return null;
  try {
    const url = new URL(value, location.href);
    return ["http:", "https:", "file:", "data:", "blob:"].includes(url.protocol)
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function largeEnough(image) {
  if (image.naturalWidth >= MINIMUM_SIZE && image.naturalHeight >= MINIMUM_SIZE) return true;
  const rectangle = image.getBoundingClientRect();
  return rectangle.width >= MINIMUM_SIZE && rectangle.height >= MINIMUM_SIZE;
}

function outsideAnalysisMargin(image) {
  const rectangle = image.getBoundingClientRect();
  return (
    rectangle.bottom < -OBSERVER_MARGIN ||
    rectangle.right < -OBSERVER_MARGIN ||
    rectangle.top > innerHeight + OBSERVER_MARGIN ||
    rectangle.left > innerWidth + OBSERVER_MARGIN
  );
}

function prepareSource(image) {
  const url = imageUrl(image);
  if (!url || !largeEnough(image)) return null;
  const previous = sources.get(image);
  if (previous?.url === url) return previous;
  const cacheKey = `${pageId}:${++requestSequence}`;
  const protocol = new URL(url).protocol;
  const shouldPrime = ["http:", "https:"].includes(protocol) && outsideAnalysisMargin(image);
  const primePromise = shouldPrime
    ? chrome.runtime
        .sendMessage({ type: "prime", url, cacheKey })
        .catch(() => ({ ready: false }))
    : Promise.resolve({ ready: false, skipped: true });
  const state = { url, cacheKey, primePromise };
  sources.set(image, state);
  return state;
}

function blobAsDataUrl(url) {
  return fetch(url)
    .then((response) => response.blob())
    .then(
      (blob) =>
        new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        }),
    );
}

function enqueue(image) {
  const source = prepareSource(image);
  if (!source) return;
  const { url, cacheKey, primePromise } = source;
  const previous = seen.get(image);
  if (previous?.url === url && previous.state !== "failed") return;
  seen.set(image, { url, cacheKey, state: "queued" });
  pending.push({ image, url, cacheKey, primePromise });
  pump();
}

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function isCurrent(job) {
  const state = seen.get(job.image);
  return (
    job.image.isConnected &&
    state?.cacheKey === job.cacheKey &&
    imageUrl(job.image) === job.url
  );
}

async function requestAnalysis(job) {
  await job.primePromise;
  const requestUrl = job.url.startsWith("blob:") ? await blobAsDataUrl(job.url) : job.url;
  return chrome.runtime.sendMessage({
    type: "analyze",
    url: requestUrl,
    cacheKey: job.cacheKey,
  });
}

async function run(job) {
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt += 1) {
    if (attempt) await delay(RETRY_DELAYS[attempt - 1]);
    if (!isCurrent(job)) return;
    try {
      const result = await requestAnalysis(job);
      if (!result?.error && typeof result?.score === "number" && isCurrent(job)) {
        seen.set(job.image, {
          url: job.url,
          cacheKey: job.cacheKey,
          state: "done",
          result,
        });
        render(job.image, result);
        return;
      }
    } catch {
      // A bounded retry below handles transient fetch, messaging, or session failures.
    }
  }
  if (isCurrent(job)) {
    seen.set(job.image, { url: job.url, cacheKey: job.cacheKey, state: "failed" });
  }
}

function pump() {
  while (active < 2 && pending.length) {
    active += 1;
    run(pending.shift()).finally(() => {
      active -= 1;
      pump();
    });
  }
}

const observer = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) if (entry.isIntersecting) enqueue(entry.target);
  },
  { rootMargin: `${OBSERVER_MARGIN}px` },
);

function watch(image) {
  if (image.dataset.form65Watched) return;
  image.dataset.form65Watched = "1";
  const loaded = () => {
    clearPresentation(image);
    seen.delete(image);
    sources.delete(image);
    observer.unobserve(image);
    prepareSource(image);
    observer.observe(image);
  };
  image.addEventListener("load", loaded);
  if (image.complete && image.naturalWidth) loaded();
}

function scan(root = document) {
  root.querySelectorAll?.("img").forEach(watch);
}

const mutations = new MutationObserver((records) => {
  for (const record of records) {
    if (record.type === "attributes" && record.target instanceof HTMLImageElement) {
      const image = record.target;
      const previous = sources.get(image);
      if (previous?.url !== imageUrl(image)) {
        clearPresentation(image);
        seen.delete(image);
        observer.unobserve(image);
        sources.delete(image);
      }
    }
    for (const node of record.addedNodes) {
      if (!(node instanceof Element)) continue;
      if (node instanceof HTMLImageElement) watch(node);
      else scan(node);
    }
  }
  schedulePosition();
});

let frame = 0;
function schedulePosition() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    for (const [image, badge] of badges) {
      if (!image.isConnected) {
        badge.remove();
        badges.delete(image);
      } else {
        position(image, badge);
      }
    }
  });
}

scan();
mutations.observe(document.documentElement, {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ["src", "srcset"],
});
addEventListener("scroll", schedulePosition, { passive: true, capture: true });
addEventListener("resize", schedulePosition, { passive: true });

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "page-report") {
    const images = [];
    for (const image of document.images) {
      const state = seen.get(image);
      if (state?.state === "done") {
        images.push({ url: state.url, score: state.result.score, backend: state.result.backend });
      }
    }
    sendResponse({ threshold: THRESHOLD, images });
  }
});
