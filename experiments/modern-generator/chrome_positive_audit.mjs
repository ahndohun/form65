import { cp, link, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import puppeteer from "puppeteer-core";

const root = resolve(import.meta.dirname, "../..");
const extensionPath = resolve(process.env.FORM65_EXTENSION_PATH || join(root, "dist"));
const dataRoot = resolve(
  process.env.FORM65_DATA_ROOT || "/private/tmp/form65-xaigd-modern",
);
const cleanReportPath = resolve(
  process.env.FORM65_CLEAN_REPORT ||
    join(root, "experiments/modern-generator/xaigd-clean-materialization.json"),
);
const viewsReportPath = resolve(
  process.env.FORM65_VIEWS_REPORT ||
    join(root, "experiments/modern-generator/xaigd-delivery-materialization.json"),
);
const outputPath = resolve(
  process.env.FORM65_OUTPUT ||
    join(root, "experiments/modern-generator/chrome-positive-audit.json"),
);
const delivery = process.env.FORM65_DELIVERY || "clean";
const kind = process.env.FORM65_KIND || "candidate";
const chrome =
  process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const threshold = 0.65;
if (!["clean", "web", "hard"].includes(delivery)) {
  throw new Error(`invalid FORM65_DELIVERY: ${delivery}`);
}
if (!["baseline", "candidate"].includes(kind)) {
  throw new Error(`invalid FORM65_KIND: ${kind}`);
}

const cleanReport = JSON.parse(await readFile(cleanReportPath, "utf8"));
const sourceRecords =
  delivery === "clean"
    ? cleanReport.records
    : JSON.parse(await readFile(viewsReportPath, "utf8")).records.filter(
        (row) => row.delivery === delivery,
      );
if (sourceRecords.length !== 1170) {
  throw new Error(`expected 1170 ${delivery} rows, got ${sourceRecords.length}`);
}
const selectionIdentitySha256 = cleanReport.selectionIdentitySha256;
const staging = join(extensionPath, "model", "_verify", "ai");
const profile = await mkdtemp(join(tmpdir(), `form65-xaigd-${kind}-${delivery}-`));

async function hardlinkOrCopy(source, destination) {
  try {
    await link(source, destination);
  } catch (error) {
    if (!["EXDEV", "EPERM", "EACCES", "EEXIST"].includes(error.code)) throw error;
    await cp(source, destination);
  }
}

await rm(join(extensionPath, "model", "_verify"), { recursive: true, force: true });
await mkdir(staging, { recursive: true });
const files = [];
for (const row of sourceRecords.sort((left, right) => left.rowIndex - right.rowIndex)) {
  const source = join(dataRoot, row.localPath);
  const extension = extname(row.localPath).toLowerCase() || ".img";
  const name = `${String(row.rowIndex).padStart(5, "0")}-${row.sha256}${extension}`;
  const destination = join(staging, name);
  await hardlinkOrCopy(source, destination);
  files.push({
    file: `ai/${name}`,
    rowIndex: row.rowIndex,
    generator: row.generator,
    uid: row.uid,
    sourceSha256: row.sha256,
  });
}
console.log(`staged ${files.length} hardlinked images for ${kind}/${delivery}`);

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  enableExtensions: true,
  userDataDir: profile,
  protocolTimeout: 1_200_000,
  args: ["--no-first-run", "--no-default-browser-check"],
});

try {
  const extensionId = await browser.installExtension(extensionPath);
  const page = await browser.newPage();
  await page.goto(`chrome-extension://${extensionId}/model/model.json`, {
    waitUntil: "domcontentloaded",
  });
  await page.setOfflineMode(true);
  console.log(`Chrome offline before inference; extension ${extensionId}`);

  const rows = [];
  for (let start = 0; start < files.length; start += 20) {
    const batch = files.slice(start, start + 20);
    const results = await page.evaluate(async (items) => {
      const output = [];
      for (const item of items) {
        const url = chrome.runtime.getURL(`model/_verify/${item.file}`);
        const result = await chrome.runtime.sendMessage({
          type: "analyze",
          url,
          cacheKey: `${item.rowIndex}:${item.sourceSha256}`,
        });
        output.push({ ...item, ...result });
      }
      return output;
    }, batch);
    rows.push(...results);
    console.log(`${Math.min(files.length, start + batch.length)}/${files.length}`);
  }

  const errors = rows.filter((row) => row.error || !Number.isFinite(row.score));
  const backends = [...new Set(rows.map((row) => row.backend))].sort();
  const perGenerator = {};
  for (const generator of [...new Set(rows.map((row) => row.generator))].sort()) {
    const generatorRows = rows.filter((row) => row.generator === generator);
    perGenerator[generator] = {
      images: generatorRows.length,
      aiRecall:
        generatorRows.filter((row) => row.score >= threshold).length / generatorRows.length,
    };
  }
  const recalls = Object.values(perGenerator).map((row) => row.aiRecall);
  const warmMs = rows
    .slice(1)
    .map((row) => row.ms)
    .filter(Number.isFinite)
    .sort((left, right) => left - right);
  const percentile = (values, fraction) =>
    values[Math.min(values.length - 1, Math.floor(values.length * fraction))];
  const report = {
    experiment: "FORM65-X-AIGD-modern-generator-audit",
    kind,
    delivery,
    threshold,
    selectionIdentitySha256,
    extensionId,
    offlineBeforeInference: true,
    images: rows.length,
    generators: Object.keys(perGenerator).length,
    uidClusters: new Set(rows.map((row) => row.uid)).size,
    backend: backends,
    errors: errors.length,
    aggregateAiRecall: rows.filter((row) => row.score >= threshold).length / rows.length,
    generatorMacroAiRecall: recalls.reduce((sum, value) => sum + value, 0) / recalls.length,
    worstGeneratorAiRecall: Math.min(...recalls),
    perGenerator,
    warmLatencyMs: {
      samples: warmMs.length,
      median: percentile(warmMs, 0.5),
      p95: percentile(warmMs, 0.95),
      max: warmMs.at(-1),
    },
    rows,
  };
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ ...report, rows: null }, null, 2));
  if (
    report.images !== 1170 ||
    report.generators !== 13 ||
    report.uidClusters !== 570 ||
    report.errors !== 0 ||
    report.backend.length !== 1 ||
    report.backend[0] !== "webgpu"
  ) {
    throw new Error("Chrome completeness/backend gate failed");
  }
} finally {
  await browser.close();
  await rm(profile, { recursive: true, force: true });
  await rm(join(extensionPath, "model", "_verify"), { recursive: true, force: true });
}
