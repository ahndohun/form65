const THRESHOLD = 0.65;
const MINIMUM_SIZE = 96;
const seen = new WeakMap();
const badges = new Map();
const pending = [];
let active = 0;
let layer = null;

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
  image.classList.toggle("form65-blurred", flagged);
  position(image, badge);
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
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  return width >= MINIMUM_SIZE && height >= MINIMUM_SIZE;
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
  const url = imageUrl(image);
  if (!url || !largeEnough(image)) return;
  const previous = seen.get(image);
  if (previous?.url === url) return;
  seen.set(image, { url, state: "queued" });
  pending.push({ image, url });
  pump();
}

async function run(job) {
  try {
    const requestUrl = job.url.startsWith("blob:") ? await blobAsDataUrl(job.url) : job.url;
    const result = await chrome.runtime.sendMessage({
      type: "analyze",
      url: requestUrl,
      cacheKey: job.url,
    });
    if (!result?.error && typeof result?.score === "number" && job.image.isConnected) {
      seen.set(job.image, { url: job.url, state: "done", result });
      render(job.image, result);
    } else {
      seen.set(job.image, { url: job.url, state: "failed" });
    }
  } catch {
    seen.delete(job.image);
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
  { rootMargin: "256px" },
);

function watch(image) {
  if (image.dataset.form65Watched) return;
  image.dataset.form65Watched = "1";
  if (image.complete && image.naturalWidth) observer.observe(image);
  else image.addEventListener("load", () => observer.observe(image), { once: true });
}

function scan(root = document) {
  root.querySelectorAll?.("img").forEach(watch);
}

const mutations = new MutationObserver((records) => {
  for (const record of records) {
    if (record.type === "attributes" && record.target instanceof HTMLImageElement) {
      seen.delete(record.target);
      observer.observe(record.target);
    }
    for (const node of record.addedNodes) {
      if (!(node instanceof Element)) continue;
      if (node instanceof HTMLImageElement) watch(node);
      else scan(node);
    }
  }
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
