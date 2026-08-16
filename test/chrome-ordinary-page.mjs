import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import puppeteer from "puppeteer-core";

const root = resolve(import.meta.dirname, "..");
const extension = resolve(process.env.FORM65_EXTENSION_PATH || join(root, "dist"));
const chrome =
  process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const profile = await mkdtemp(join(tmpdir(), "form65-ordinary-"));
const reportPath = resolve(
  process.env.FORM65_ORDINARY_REPORT || join(root, "artifacts", "chrome-ordinary-page.json"),
);
await mkdir(join(root, "artifacts"), { recursive: true });

function bmpFixture(seed) {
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
      bytes[offset] = (x * (seed + 3) + y) & 255;
      bytes[offset + 1] = (y * (seed + 5) + x * 2) & 255;
      bytes[offset + 2] = ((x ^ y) * (seed + 7)) & 255;
    }
  }
  return bytes;
}

const httpFixture = bmpFixture(3);
const dynamicFixture = bmpFixture(9);
const dynamicDataUrl = `data:image/bmp;base64,${dynamicFixture.toString("base64")}`;
const html = `<!doctype html><meta charset="utf-8"><title>ordinary image page</title>
  <style>body{margin:0}.spacer{height:2600px}main{display:flex;gap:20px;padding:20px}img,iframe{width:320px;height:260px;object-fit:cover;border:0}</style>
  <div class="spacer"></div><main><img id="http-image" src="/fixture.bmp" alt="ordinary HTTP image"><iframe src="/frame.html" title="ordinary image frame"></iframe></main>`;
const frameHtml = `<!doctype html><meta charset="utf-8"><style>body{margin:0}img{width:100%;height:260px;object-fit:cover}</style><img id="frame-image" src="${dynamicDataUrl}" alt="ordinary iframe image">`;

let imageRequests = 0;
const server = createServer((request, response) => {
  if (request.url === "/fixture.bmp") {
    imageRequests += 1;
    response.writeHead(200, {
      "content-type": "image/bmp",
      "cache-control": "public, max-age=31536000, immutable",
    });
    response.end(httpFixture);
    return;
  }
  if (request.url === "/frame.html") {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(frameHtml);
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
  await page.setViewport({ width: 900, height: 700, deviceScaleFactor: 1 });
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle0" });
  await page.waitForFunction(
    () => {
      const image = document.querySelector("#http-image");
      return image?.complete && image.naturalWidth > 0 && image.dataset.form65Watched === "1";
    },
    { timeout: 15_000 },
  );
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await page.waitForFunction(
    () => document.querySelector("#http-image")?.dataset.form65Backend === "webgpu",
    { timeout: 300_000 },
  );
  const frame = page.frames().find((candidate) => candidate.url().endsWith("/frame.html"));
  if (!frame) throw new Error("ordinary iframe did not load");
  await frame.waitForFunction(
    () => document.querySelector("#frame-image")?.dataset.form65Backend === "webgpu",
    { timeout: 300_000 },
  );
  const frameResult = await frame.$eval("#frame-image", (image) => ({
    score: Number(image.dataset.form65Score),
    backend: image.dataset.form65Backend,
    badges: document.querySelectorAll(".form65-badge").length,
  }));
  const scoresBeforeOffline = await page.$$eval("img[data-form65-score]", (images) => images.length);
  const requestsBeforeOffline = imageRequests;
  await closeServer();
  await page.setOfflineMode(true);

  await page.evaluate((dataUrl) => {
    const main = document.querySelector("main");
    const dataImage = document.createElement("img");
    dataImage.id = "dynamic-data-image";
    dataImage.alt = "dynamically inserted data image";
    dataImage.src = dataUrl;
    main.appendChild(dataImage);

    fetch(dataUrl)
      .then((response) => response.blob())
      .then((blob) => {
        const blobImage = document.createElement("img");
        blobImage.id = "dynamic-blob-image";
        blobImage.alt = "dynamically inserted blob image";
        blobImage.src = URL.createObjectURL(blob);
        main.appendChild(blobImage);
      });
  }, dynamicDataUrl);
  await page.waitForFunction(
    () =>
      document.querySelectorAll("img[data-form65-watched]").length === 3 &&
      document.querySelectorAll("img[data-form65-score]").length === 3,
    { timeout: 300_000 },
  );

  const results = await page.$$eval("img", (images) =>
    images.map((image) => ({
      id: image.id,
      score: Number(image.dataset.form65Score),
      backend: image.dataset.form65Backend,
      source: image.dataset.form65Source,
      filter: getComputedStyle(image).filter,
    })),
  );
  const badges = await page.$$eval(".form65-badge", (nodes) =>
    nodes.map((node) => node.textContent),
  );
  const reveal = await page.evaluate(() => {
    const badge = document.querySelector(".form65-badge.form65-flagged");
    const image = document.querySelector("img.form65-blurred");
    if (!badge || !image) return null;
    const before = getComputedStyle(image).filter;
    badge.click();
    const revealed = getComputedStyle(image).filter;
    badge.click();
    return { before, revealed, restored: getComputedStyle(image).filter };
  });
  const report = {
    scoresBeforeOffline,
    initialModelSetupCompleted: scoresBeforeOffline === 1,
    serverClosedBeforeAdditionalInference: !server.listening,
    browserOfflineBeforeAdditionalInference: true,
    imageRequestsBeforeOffline: requestsBeforeOffline,
    imageRequestsAfterOffline: imageRequests,
    results,
    frameResult,
    badges,
    reveal,
    diagnostics,
  };
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));

  if (scoresBeforeOffline !== 1) throw new Error("ordinary HTTP image was not scored first");
  if (imageRequests !== requestsBeforeOffline) {
    throw new Error("an HTTP image request occurred after the offline gate");
  }
  if (results.length !== 3 || badges.length !== 3) throw new Error("not every image was scored");
  if (results.some((result) => result.backend !== "webgpu" || !Number.isFinite(result.score))) {
    throw new Error("ordinary-page image did not receive a local WebGPU score");
  }
  if (
    frameResult.backend !== "webgpu" ||
    !Number.isFinite(frameResult.score) ||
    frameResult.badges !== 1
  ) {
    throw new Error("ordinary iframe image did not receive a local WebGPU score and badge");
  }
  if (
    !reveal ||
    reveal.before === "none" ||
    reveal.revealed !== "none" ||
    reveal.restored !== reveal.before
  ) {
    throw new Error(`reveal toggle failed: ${JSON.stringify(reveal)}`);
  }
  if (diagnostics.length) throw new Error(`page diagnostics: ${diagnostics.join(" | ")}`);
} finally {
  await closeServer();
  await browser.close();
  await rm(profile, { recursive: true, force: true });
}
