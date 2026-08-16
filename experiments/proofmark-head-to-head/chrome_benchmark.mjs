import { cp, link, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import puppeteer from 'puppeteer-core';

const root = resolve(import.meta.dirname, '../..');
const extensionPath = resolve(process.env.FORM65_EXTENSION_PATH || join(root, 'dist'));
const dataRoot = resolve(process.env.FORM65_DATA_ROOT || '/private/tmp/form65-proofmark-head-to-head/locked');
const materializationPath = resolve(
  process.env.FORM65_MATERIALIZATION || join(root, 'experiments/proofmark-head-to-head/materialization.json'),
);
const outputPath = resolve(
  process.env.FORM65_OUTPUT || join(root, 'experiments/proofmark-head-to-head/form65-clean.json'),
);
const delivery = process.env.FORM65_DELIVERY || 'clean';
const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const threshold = 0.65;
if (!['clean', 'web'].includes(delivery)) throw new Error(`Invalid FORM65_DELIVERY: ${delivery}`);

const materialization = JSON.parse(await readFile(materializationPath, 'utf8'));
if (materialization.count !== 1749 || materialization.rows.length !== 1749) {
  throw new Error(`Expected 1749 locked rows, got ${materialization.rows.length}`);
}
const staging = join(extensionPath, 'model', '_verify');
const profile = await mkdtemp(join(tmpdir(), `form65-proofmark-${delivery}-`));

async function hardlinkOrCopy(source, destination) {
  try {
    await link(source, destination);
  } catch (error) {
    if (!['EXDEV', 'EPERM', 'EACCES', 'EEXIST'].includes(error.code)) throw error;
    await cp(source, destination);
  }
}

await rm(staging, { recursive: true, force: true });
const files = [];
for (const row of materialization.rows) {
  const relativePath = delivery === 'clean' ? row.originalRelativePath : row.webRelativePath;
  const source = join(dataRoot, relativePath);
  const extension = extname(relativePath).toLowerCase() || '.img';
  const name = `${row.label}-${row.sourceRow}-${row.sourceSha256}${extension}`;
  const destination = join(staging, row.label, name);
  await mkdir(resolve(destination, '..'), { recursive: true });
  await hardlinkOrCopy(source, destination);
  files.push({
    file: `${row.label}/${name}`,
    label: row.label,
    domain: row.domain,
    sourceRow: row.sourceRow,
    sourceSha256: row.sourceSha256,
    deliveredSha256: delivery === 'clean' ? row.sourceSha256 : row.webSha256,
  });
}
const aiCount = files.filter((row) => row.label === 'ai').length;
const realCount = files.filter((row) => row.label === 'real').length;
if (aiCount !== 874 || realCount !== 875) throw new Error(`Unexpected labels: ${aiCount} AI / ${realCount} real`);
console.log(`staged ${files.length} locked ${delivery} images (${aiCount} AI / ${realCount} real)`);

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  enableExtensions: true,
  userDataDir: profile,
  protocolTimeout: 1_200_000,
  args: ['--no-first-run', '--no-default-browser-check'],
});

try {
  const extensionId = await browser.installExtension(extensionPath);
  const page = await browser.newPage();
  await page.goto(`chrome-extension://${extensionId}/model/model.json`, { waitUntil: 'domcontentloaded' });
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
          type: 'analyze',
          url,
          cacheKey: `${item.label}:${item.sourceRow}:${item.deliveredSha256}`,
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
  const aiRows = rows.filter((row) => row.label === 'ai');
  const realRows = rows.filter((row) => row.label === 'real');
  const aiRecall = aiRows.filter((row) => row.score >= threshold).length / aiRows.length;
  const realRecall = realRows.filter((row) => row.score < threshold).length / realRows.length;
  const perGenerator = {};
  for (const generator of [...new Set(aiRows.map((row) => row.domain))].sort()) {
    const generatorRows = aiRows.filter((row) => row.domain === generator);
    perGenerator[generator] = {
      images: generatorRows.length,
      aiRecall: generatorRows.filter((row) => row.score >= threshold).length / generatorRows.length,
    };
  }
  const warmMs = rows.slice(1).map((row) => row.ms).filter(Number.isFinite).sort((a, b) => a - b);
  const percentile = (values, fraction) => values[Math.min(values.length - 1, Math.floor(values.length * fraction))];
  const report = {
    experiment: 'FORM65-vs-Proofmark-locked-head-to-head',
    delivery,
    threshold,
    materializationIdentitySha256: materialization.identitySha256,
    extensionId,
    offlineBeforeInference: true,
    images: rows.length,
    counts: { ai: aiRows.length, real: realRows.length },
    backend: backends,
    errors: errors.length,
    metrics: { aiRecall, realRecall, balancedAccuracy: (aiRecall + realRecall) / 2 },
    worstGeneratorAiRecall: Math.min(...Object.values(perGenerator).map((row) => row.aiRecall)),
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
    report.images !== 1749 ||
    report.counts.ai !== 874 ||
    report.counts.real !== 875 ||
    Object.keys(report.perGenerator).length !== 7 ||
    report.errors !== 0 ||
    report.backend.length !== 1 ||
    report.backend[0] !== 'webgpu'
  ) {
    throw new Error('Chrome completeness/backend gate failed');
  }
} finally {
  await browser.close();
  await rm(profile, { recursive: true, force: true });
  await rm(staging, { recursive: true, force: true });
}
