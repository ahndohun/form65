import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import puppeteer from "puppeteer-core";

const root = resolve(import.meta.dirname, "..");
const extension = join(root, "dist");
const chrome =
  process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const profile = await mkdtemp(join(tmpdir(), "form65-correctness-"));
const reportPath = resolve(
  process.env.FORM65_CORRECTNESS_REPORT || join(root, "artifacts", "chrome-correctness.json"),
);
await mkdir(join(root, "artifacts"), { recursive: true });

function bmpFixture(kind) {
  const width = 192;
  const height = 192;
  const rowBytes = width * 3;
  const bytes = Buffer.alloc(54 + rowBytes * height);
  bytes.write("BM", 0, 2, "ascii");
  bytes.writeUInt32LE(bytes.length, 2);
  bytes.writeUInt32LE(54, 10);
  bytes.writeUInt32LE(40, 14);
  bytes.writeInt32LE(width, 18);
  bytes.writeInt32LE(height, 22);
  bytes.writeUInt16LE(1, 26);
  bytes.writeUInt16LE(24, 28);
  bytes.writeUInt32LE(rowBytes * height, 34);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = 54 + (height - 1 - y) * rowBytes + x * 3;
      if (kind === "gradient") {
        bytes[offset] = Math.round((255 * (x + y)) / (width + height - 2));
        bytes[offset + 1] = Math.round((255 * y) / (height - 1));
        bytes[offset + 2] = Math.round((255 * x) / (width - 1));
      } else {
        bytes[offset] = (x * 6 + y) & 255;
        bytes[offset + 1] = (y * 8 + x * 2) & 255;
        bytes[offset + 2] = ((x ^ y) * 10) & 255;
      }
    }
  }
  return bytes;
}

const aiBytes = bmpFixture("pattern");
const realBytes = bmpFixture("gradient");
const requests = { retry: 0, mutable: 0 };
let mutableBytes = aiBytes;
const html = `<!doctype html><meta charset="utf-8"><title>FORM/65 correctness QA</title>
  <style>body{margin:0}.spacer{height:2200px}main{display:flex;gap:20px;padding:20px}img{width:384px;height:384px;object-fit:cover}</style>
  <div class="spacer"></div><main>
    <img id="retry" src="/retry.jpg" alt="one-time fetch failure">
    <img id="mutable" src="/mutable.jpg" alt="same URL changing bytes">
  </main>`;

const server = createServer((request, response) => {
  if (request.url === "/retry.jpg") {
    requests.retry += 1;
    if (requests.retry === 2) {
      response.writeHead(503, { "cache-control": "no-store" });
      response.end("one-time extension fetch failure");
      return;
    }
    response.writeHead(200, { "content-type": "image/jpeg", "cache-control": "no-store" });
    response.end(aiBytes);
    return;
  }
  if (request.url === "/mutable.jpg") {
    requests.mutable += 1;
    response.writeHead(200, { "content-type": "image/jpeg", "cache-control": "no-store" });
    response.end(mutableBytes);
    return;
  }
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  response.end(html);
});
await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
const { port } = server.address();

async function closeServer() {
  if (!server.listening) return;
  const closed = new Promise((resolveClose) => server.close(resolveClose));
  server.closeAllConnections?.();
  await closed;
}

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  enableExtensions: [extension],
  userDataDir: profile,
  protocolTimeout: 600_000,
  args: ["--no-first-run", "--no-default-browser-check"],
});

try {
  const page = await browser.newPage();
  const diagnostics = [];
  page.on("console", (message) => diagnostics.push(`console:${message.type()}:${message.text()}`));
  page.on("pageerror", (error) => diagnostics.push(`pageerror:${error.message}`));
  await page.setViewport({ width: 1000, height: 700, deviceScaleFactor: 1 });
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle0" });
  await page.waitForFunction(
    () =>
      [...document.images].every(
        (image) => image.complete && image.naturalWidth > 0 && image.dataset.form65Watched === "1",
      ),
    { timeout: 15_000 },
  );
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await page.waitForFunction(
    () => [...document.images].every((image) => image.dataset.form65Backend === "webgpu"),
    { timeout: 300_000 },
  );

  const initial = await page.$$eval("img", (images) =>
    Object.fromEntries(
      images.map((image) => [
        image.id,
        {
          score: Number(image.dataset.form65Score),
          backend: image.dataset.form65Backend,
          source: image.dataset.form65Source,
        },
      ]),
    ),
  );
  const requestsAfterInitial = { ...requests };

  mutableBytes = realBytes;
  await page.evaluate(() => {
    const image = document.querySelector("#mutable");
    image.src = image.src;
  });
  await page.waitForFunction(
    (oldScore) => {
      const image = document.querySelector("#mutable");
      return (
        image?.dataset.form65Backend === "webgpu" &&
        Number.isFinite(Number(image.dataset.form65Score)) &&
        Number(image.dataset.form65Score) !== oldScore
      );
    },
    { timeout: 300_000 },
    initial.mutable.score,
  );

  const finalMutable = await page.$eval("#mutable", (image) => ({
    score: Number(image.dataset.form65Score),
    backend: image.dataset.form65Backend,
    source: image.dataset.form65Source,
  }));
  await page.evaluate(() => {
    document.querySelector("#mutable").src =
      "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
  });
  await page.waitForFunction(
    () => {
      const image = document.querySelector("#mutable");
      return image?.complete && image.naturalWidth === 1 && !image.dataset.form65Score;
    },
    { timeout: 15_000 },
  );
  const clearedMutable = await page.$eval("#mutable", (image) => ({
    hasScore: "form65Score" in image.dataset,
    hasBackend: "form65Backend" in image.dataset,
    hasSource: "form65Source" in image.dataset,
    filter: getComputedStyle(image).filter,
    badges: document.querySelectorAll(".form65-badge").length,
  }));
  const report = {
    transientFetchRecovered: requestsAfterInitial.retry >= 3 && Number.isFinite(initial.retry.score),
    mutableUrlReanalyzed:
      requests.mutable >= 3 &&
      Number.isFinite(initial.mutable.score) &&
      Number.isFinite(finalMutable.score) &&
      // This is a cache-generation test, not an accuracy fixture. A fresh request,
      // direct-source result, and score change above numeric repeat noise prove that
      // the replacement bytes were inferred instead of reusing the URL's old score.
      Math.abs(initial.mutable.score - finalMutable.score) > 1e-6,
    requestsAfterInitial,
    requestsFinal: { ...requests },
    initial,
    finalMutable,
    stalePresentationCleared:
      !clearedMutable.hasScore &&
      !clearedMutable.hasBackend &&
      !clearedMutable.hasSource &&
      clearedMutable.filter === "none" &&
      clearedMutable.badges === 1,
    clearedMutable,
    diagnostics,
  };
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));

  if (!report.transientFetchRecovered) throw new Error("transient fetch did not recover");
  if (!report.mutableUrlReanalyzed) throw new Error("mutable URL reused a stale result");
  if (!report.stalePresentationCleared) {
    throw new Error("a replaced small image retained its previous score or presentation");
  }
  if (initial.retry.backend !== "webgpu" || finalMutable.backend !== "webgpu") {
    throw new Error("correctness fixture did not use WebGPU");
  }
  if (initial.retry.source !== "direct") {
    throw new Error(`failed prime did not fall back to direct fetch: ${initial.retry.source}`);
  }
  if (initial.mutable.source !== "primed" || finalMutable.source !== "direct") {
    throw new Error("mutable URL did not use the expected primed-then-direct generations");
  }
  if (diagnostics.length) throw new Error(`page diagnostics: ${diagnostics.join(" | ")}`);
} finally {
  await closeServer();
  await browser.close();
  await rm(profile, { recursive: true, force: true });
}
