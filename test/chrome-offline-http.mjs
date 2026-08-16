import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import puppeteer from "puppeteer-core";

const root = resolve(import.meta.dirname, "..");
const extension = join(root, "dist");
const chrome =
  process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const profile = await mkdtemp(join(tmpdir(), "form65-offline-http-"));
const output = resolve(
  process.env.FORM65_OFFLINE_HTTP_REPORT || join(root, "artifacts", "chrome-offline-http.json"),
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

const warm = bmpFixture(1);
const cacheable = bmpFixture(3);
const noStore = bmpFixture(9);
const warmDataUrl = `data:image/bmp;base64,${warm.toString("base64")}`;
const html = `<!doctype html><meta charset="utf-8"><title>offline HTTP evaluator probe</title>
  <style>body{margin:0}.warm{width:192px;height:192px}.spacer{height:2800px}main{display:flex;gap:24px}main img{width:256px;height:256px}</style>
  <img class="warm" id="warm" src="${warmDataUrl}" alt="model warmup">
  <div class="spacer"></div><main>
    <img id="cacheable" src="/cacheable.bmp" alt="cacheable HTTP fixture">
    <img id="no-store" src="/no-store.bmp" alt="no-store HTTP fixture">
  </main>`;

const requests = [];
const server = createServer((request, response) => {
  requests.push(request.url);
  if (request.url === "/cacheable.bmp") {
    response.writeHead(200, {
      "content-type": "image/bmp",
      "cache-control": "public, max-age=31536000, immutable",
    });
    response.end(cacheable);
    return;
  }
  if (request.url === "/no-store.bmp") {
    response.writeHead(200, {
      "content-type": "image/bmp",
      "cache-control": "no-store",
    });
    response.end(noStore);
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
  protocolTimeout: 120_000,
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
    () =>
      document.querySelector("#warm")?.dataset.form65Backend === "webgpu" &&
      [...document.querySelectorAll("main img")].every(
        (image) => image.complete && image.naturalWidth > 0 && image.dataset.form65Watched === "1",
      ),
    { timeout: 120_000 },
  );
  const before = await page.$$eval("img", (images) =>
    images.map((image) => ({ id: image.id, score: image.dataset.form65Score ?? null })),
  );
  const requestsBeforeShutdown = [...requests];
  await closeServer();
  await page.setOfflineMode(true);
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));

  const completed = await Promise.race([
    page
      .waitForFunction(
        () => [...document.querySelectorAll("main img")].every((image) => image.dataset.form65Score),
        { timeout: 20_000 },
      )
      .then(() => true)
      .catch(() => false),
    new Promise((resolveTimeout) => setTimeout(() => resolveTimeout(false), 21_000)),
  ]);
  const after = await page.$$eval("img", (images) =>
    images.map((image) => ({
      id: image.id,
      score: image.dataset.form65Score ?? null,
      backend: image.dataset.form65Backend ?? null,
      source: image.dataset.form65Source ?? null,
      filter: getComputedStyle(image).filter,
    })),
  );
  const report = {
    experimentStartCommit: "ab5a73654ec32a8f3e0339920e82ebe3d15b6c89",
    candidateWorktree: process.env.FORM65_CANDIDATE_WORKTREE === "1",
    completedWithin20Seconds: completed,
    serverClosedBeforeTargetInference: !server.listening,
    browserOfflineBeforeTargetInference: true,
    requestsBeforeShutdown,
    requestsAfterShutdown: requests,
    before,
    after,
    diagnostics,
  };
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
} finally {
  await closeServer();
  await browser.close();
  await rm(profile, { recursive: true, force: true });
}
