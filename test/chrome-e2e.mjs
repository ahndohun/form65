import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import puppeteer from "puppeteer-core";

const root = resolve(import.meta.dirname, "..");
const extension = resolve(process.env.FORM65_EXTENSION_PATH || join(root, "dist"));
const dataset = process.env.FORM65_QA_DATASET || null;
const chrome =
  process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const profile = await mkdtemp(join(tmpdir(), "form65-chrome-"));
const reportPath = resolve(
  process.env.FORM65_E2E_REPORT || join(root, "artifacts", "chrome-e2e.json"),
);
const screenshotPath = resolve(
  process.env.FORM65_E2E_SCREENSHOT || join(root, "artifacts", "chrome-e2e.png"),
);
await mkdir(join(root, "artifacts"), { recursive: true });

function bmpFixture(name, seed) {
  const width = 128;
  const height = 128;
  const rowBytes = width * 3;
  const pixels = rowBytes * height;
  const bytes = Buffer.alloc(54 + pixels);
  bytes.write("BM", 0, 2, "ascii");
  bytes.writeUInt32LE(bytes.length, 2);
  bytes.writeUInt32LE(54, 10);
  bytes.writeUInt32LE(40, 14);
  bytes.writeInt32LE(width, 18);
  bytes.writeInt32LE(height, 22);
  bytes.writeUInt16LE(1, 26);
  bytes.writeUInt16LE(24, 28);
  bytes.writeUInt32LE(pixels, 34);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = 54 + (height - 1 - y) * rowBytes + x * 3;
      bytes[offset] = (x * (seed + 3) + y * 2) & 255;
      bytes[offset + 1] = (y * (seed + 5) + (x >> 1) * 3) & 255;
      bytes[offset + 2] = ((x ^ y) * (seed + 7)) & 255;
    }
  }
  return { label: "fixture", name, dataUrl: `data:image/bmp;base64,${bytes.toString("base64")}` };
}

const samples = [];
if (dataset) {
  const mime = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
  };
  for (const label of ["real", "ai"]) {
    const directory = join(dataset, label);
    const names = (await readdir(directory))
      .filter((name) => mime[extname(name).toLowerCase()])
      .sort()
      .slice(0, 2);
    for (const name of names) {
      const bytes = await readFile(join(directory, name));
      samples.push({
        label,
        name,
        dataUrl: `data:${mime[extname(name).toLowerCase()]};base64,${bytes.toString("base64")}`,
      });
    }
  }
} else {
  samples.push(
    bmpFixture("fixture-1.bmp", 1),
    bmpFixture("fixture-2.bmp", 5),
    bmpFixture("fixture-3.bmp", 11),
    bmpFixture("fixture-4.bmp", 17),
  );
}

const cards = samples
  .map(
    (sample) => `
      <figure>
        <img src="${sample.dataUrl}" alt="${sample.name}" data-expected="${sample.label}">
        <figcaption>${sample.label} · ${sample.name}</figcaption>
      </figure>`,
  )
  .join("");
const html = `<!doctype html>
  <meta charset="utf-8">
  <title>FORM/65 offline QA</title>
  <style>
    body { margin: 0; background: #f4f1e8; color: #111; font: 16px system-ui; }
    .spacer { height: 3000px; display: grid; place-items: end center; }
    main { display: grid; grid-template-columns: repeat(2, 420px); gap: 28px; padding: 40px; }
    figure { margin: 0; }
    img { display: block; width: 420px; height: 300px; object-fit: cover; }
    figcaption { padding-top: 8px; }
  </style>
  <div class="spacer">Scroll target below</div>
  <main>${cards}</main>`;

const server = createServer((_request, response) => {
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
console.log("Chrome launched with a clean profile and unpacked extension");

const diagnostics = [];
try {
  const page = await browser.newPage();
  page.on("console", (message) => diagnostics.push(`console:${message.type()}:${message.text()}`));
  page.on("pageerror", (error) => diagnostics.push(`pageerror:${error.message}`));
  await page.setViewport({ width: 1100, height: 850, deviceScaleFactor: 1 });
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle0" });
  console.log("Normal HTTP fixture loaded; images remain below the viewport");
  await page.waitForFunction(
    (count) => document.querySelectorAll("img[data-form65-watched]").length === count,
    { timeout: 15_000 },
    samples.length,
  );
  console.log("Content script attached to every image");

  const beforeOffline = await page.$$eval("img[data-form65-score]", (images) => images.length);
  await closeServer();
  await page.setOfflineMode(true);
  console.log(`Server closed and browser offline; pre-existing scores: ${beforeOffline}`);
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  console.log("Images moved into view; waiting for local inference");
  await page.waitForFunction(
    (count) => document.querySelectorAll("img[data-form65-score]").length === count,
    { timeout: 300_000 },
    samples.length,
  );
  console.log("Every image received a DOM score while offline");

  const results = await page.$$eval("img", (images) =>
    images.map((image) => ({
      expected: image.dataset.expected,
      name: image.alt,
      score: Number(image.dataset.form65Score),
      backend: image.dataset.form65Backend,
      filter: getComputedStyle(image).filter,
    })),
  );
  const badges = await page.$$eval(".form65-badge", (nodes) =>
    nodes.map((node) => ({ text: node.textContent, flagged: node.classList.contains("form65-flagged") })),
  );
  const reveal = await page.evaluate(() => {
    const badge = document.querySelector(".form65-badge.form65-flagged");
    if (!badge) return null;
    const filters = () => [...document.images].map((image) => getComputedStyle(image).filter);
    const before = filters();
    badge.click();
    const revealed = filters();
    badge.click();
    const restored = filters();
    const changed = before.findIndex((value, index) => value !== revealed[index]);
    return {
      changed,
      before: changed >= 0 ? before[changed] : null,
      revealed: changed >= 0 ? revealed[changed] : null,
      restored: changed >= 0 ? restored[changed] : null,
    };
  });
  const extensionTarget = browser
    .targets()
    .find((target) => target.url().startsWith("chrome-extension://"));
  const extensionId = extensionTarget ? new URL(extensionTarget.url()).host : null;
  await page.screenshot({ path: screenshotPath, fullPage: false });

  const report = {
    extensionId,
    offlineBeforeInference: beforeOffline === 0,
    pageServerClosedBeforeInference: true,
    threshold: 0.65,
    results,
    badges,
    reveal,
    diagnostics,
  };
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));

  if (!report.offlineBeforeInference) throw new Error("inference started before offline gate");
  if (results.length !== samples.length || badges.length !== samples.length) {
    throw new Error(`expected ${samples.length} scored images and badges`);
  }
  for (const result of results) {
    if (!Number.isFinite(result.score)) throw new Error(`invalid score for ${result.name}`);
    if (result.backend !== "webgpu") throw new Error(`unexpected backend for ${result.name}: ${result.backend}`);
    const shouldBlur = result.score >= 0.65;
    if (shouldBlur !== (result.filter !== "none")) {
      throw new Error(`blur mismatch for ${result.name}`);
    }
  }
  if (
    !reveal ||
    reveal.changed < 0 ||
    reveal.before === "none" ||
    reveal.revealed !== "none" ||
    reveal.restored !== reveal.before
  ) {
    throw new Error(`reveal toggle failed: ${JSON.stringify(reveal)}`);
  }
} finally {
  await closeServer();
  await browser.close();
  await rm(profile, { recursive: true, force: true });
}
