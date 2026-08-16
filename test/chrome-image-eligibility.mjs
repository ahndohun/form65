import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import puppeteer from "puppeteer-core";

const root = resolve(import.meta.dirname, "..");
const extension = resolve(process.env.FORM65_EXTENSION_PATH || join(root, "dist"));
const chrome =
  process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const profile = await mkdtemp(join(tmpdir(), "form65-eligibility-"));
const reportPath = resolve(
  process.env.FORM65_ELIGIBILITY_REPORT || join(root, "artifacts", "chrome-image-eligibility.json"),
);
await mkdir(join(root, "artifacts"), { recursive: true });

function tinyBmp() {
  const width = 62;
  const height = 80;
  const paddedRowBytes = Math.ceil((width * 3) / 4) * 4;
  const pixels = paddedRowBytes * height;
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
      const offset = 54 + (height - 1 - y) * paddedRowBytes + x * 3;
      bytes[offset] = (x * 7 + y * 3) & 255;
      bytes[offset + 1] = (y * 5 + x * 2) & 255;
      bytes[offset + 2] = ((x ^ y) * 11) & 255;
    }
  }
  return bytes;
}

const image = tinyBmp();
const html = `<!doctype html><meta charset="utf-8"><title>display-size eligibility</title>
  <style>
    body{margin:20px;display:flex;align-items:flex-start;gap:30px}
    #displayed-large{width:310px;height:400px;image-rendering:auto}
    #displayed-icon{width:31px;height:40px}
  </style>
  <img id="displayed-large" src="/tiny.bmp" alt="tiny source displayed as content">
  <img id="displayed-icon" src="/tiny.bmp" alt="tiny source displayed as icon">`;
const server = createServer((request, response) => {
  if (request.url === "/tiny.bmp") {
    response.writeHead(200, { "content-type": "image/bmp", "cache-control": "no-store" });
    response.end(image);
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
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle0" });
  await page.waitForFunction(
    () => document.querySelectorAll("img[data-form65-watched]").length === 2,
    { timeout: 10_000 },
  );
  await page.waitForFunction(
    () => document.querySelector("#displayed-large")?.dataset.form65Backend === "webgpu",
    { timeout: 10_000 },
  );
  const result = await page.evaluate(() => {
    const large = document.querySelector("#displayed-large");
    const icon = document.querySelector("#displayed-icon");
    const describe = (node) => ({
      natural: [node.naturalWidth, node.naturalHeight],
      displayed: [node.getBoundingClientRect().width, node.getBoundingClientRect().height],
      score: node.dataset.form65Score ? Number(node.dataset.form65Score) : null,
      backend: node.dataset.form65Backend || null,
    });
    return {
      large: describe(large),
      icon: describe(icon),
      badges: document.querySelectorAll(".form65-badge").length,
    };
  });
  const report = { result, diagnostics };
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));

  if (
    result.large.natural[0] !== 62 ||
    result.large.natural[1] !== 80 ||
    result.large.displayed[0] < 96 ||
    result.large.displayed[1] < 96 ||
    !Number.isFinite(result.large.score) ||
    result.large.backend !== "webgpu"
  ) {
    throw new Error(`displayed content image was not analyzed: ${JSON.stringify(result.large)}`);
  }
  if (result.icon.score !== null || result.icon.backend !== null || result.badges !== 1) {
    throw new Error(`small displayed icon was not excluded: ${JSON.stringify(result)}`);
  }
  if (diagnostics.length) throw new Error(`page diagnostics: ${diagnostics.join(" | ")}`);
} finally {
  await closeServer();
  await browser.close();
  await rm(profile, { recursive: true, force: true });
}
