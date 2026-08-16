import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import puppeteer from "puppeteer-core";

const root = resolve(import.meta.dirname, "..");
const extensionPath = resolve(process.env.FORM65_EXTENSION_PATH || join(root, "dist"));
const dataset = process.env.FORM65_QA_DATASET
  ? resolve(process.env.FORM65_QA_DATASET)
  : null;
const manifestPath = process.env.FORM65_QA_MANIFEST
  ? resolve(process.env.FORM65_QA_MANIFEST)
  : null;
const evalRoot = process.env.FORM65_QA_EVAL_ROOT
  ? resolve(process.env.FORM65_QA_EVAL_ROOT)
  : null;
if (!process.env.FORM65_REFERENCE) {
  throw new Error("FORM65_REFERENCE is required");
}
const referencePath = resolve(process.env.FORM65_REFERENCE);
const outputPath = resolve(
  process.env.FORM65_PARITY_OUTPUT || join(root, "artifacts", "chrome-parity.json"),
);
const totalLimit = Number.parseInt(process.env.FORM65_LIMIT || "0", 10);
const perClassLimit = totalLimit ? Math.max(1, Math.floor(totalLimit / 2)) : null;
const minimumDecisionParity = Number.parseFloat(process.env.FORM65_MIN_DECISION_PARITY || "0.98");
const maximumBalancedAccuracyDrop = Number.parseFloat(
  process.env.FORM65_MAX_BALANCED_ACCURACY_DROP || "0.005",
);
if (!(minimumDecisionParity >= 0 && minimumDecisionParity <= 1)) {
  throw new Error(`Invalid FORM65_MIN_DECISION_PARITY: ${minimumDecisionParity}`);
}
if (!(maximumBalancedAccuracyDrop >= 0 && maximumBalancedAccuracyDrop <= 1)) {
  throw new Error(`Invalid FORM65_MAX_BALANCED_ACCURACY_DROP: ${maximumBalancedAccuracyDrop}`);
}
const staging = join(extensionPath, "model", "_verify");
const chrome =
  process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const profile = await mkdtemp(join(tmpdir(), "form65-parity-"));

const reference = JSON.parse(await readFile(referencePath, "utf8"));
const referenceByFile = new Map(reference.rows.map((row) => [row.file, row]));
const files = [];
await rm(staging, { recursive: true, force: true });
if (manifestPath) {
  if (!evalRoot) throw new Error("FORM65_QA_EVAL_ROOT is required with FORM65_QA_MANIFEST");
  const manifestRows = (await readFile(manifestPath, "utf8"))
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line, referenceIndex) => ({ ...JSON.parse(line), referenceIndex }));
  for (const label of ["real", "ai"]) {
    const targetDirectory = join(staging, label);
    await mkdir(targetDirectory, { recursive: true });
    const rows = manifestRows
      .filter((row) => row.label === label)
      .slice(0, perClassLimit || undefined);
    for (const row of rows) {
      const extension = extname(row.path).toLowerCase() || ".img";
      const name = `${row.sha256 || String(row.referenceIndex).padStart(6, "0")}${extension}`;
      await cp(join(evalRoot, row.path), join(targetDirectory, name));
      files.push({
        file: `${label}/${name}`,
        label: label === "ai" ? 1 : 0,
        identitySource: row.source,
        identityOrigId: row.orig_id,
        referenceIndex: row.referenceIndex,
      });
    }
  }
} else {
  if (!dataset) throw new Error("FORM65_QA_DATASET is required without FORM65_QA_MANIFEST");
  for (const label of ["real", "ai"]) {
    const sourceDirectory = join(dataset, label);
    const targetDirectory = join(staging, label);
    await mkdir(targetDirectory, { recursive: true });
    const names = (await readdir(sourceDirectory))
      .filter((name) => [".jpg", ".jpeg", ".png", ".webp"].includes(extname(name).toLowerCase()))
      .sort()
      .slice(0, perClassLimit || undefined);
    for (const name of names) {
      await cp(join(sourceDirectory, name), join(targetDirectory, name));
      files.push({ file: `${label}/${name}`, label: label === "ai" ? 1 : 0 });
    }
  }
}
console.log(`Staged ${files.length} images inside the self-contained extension`);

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
  console.log(`Chrome offline; extension ${extensionId}; scoring through runtime messages`);

  const chromeRows = [];
  for (let start = 0; start < files.length; start += 20) {
    const batch = files.slice(start, start + 20);
    const results = await page.evaluate(async (items) => {
      const output = [];
      for (const item of items) {
        const url = chrome.runtime.getURL(`model/_verify/${item.file}`);
        const result = await chrome.runtime.sendMessage({
          type: "analyze",
          url,
          cacheKey: item.file,
        });
        output.push({ ...item, ...result });
      }
      return output;
    }, batch);
    chromeRows.push(...results);
    console.log(`${Math.min(files.length, start + batch.length)}/${files.length}`);
  }

  const errors = chromeRows.filter((row) => row.error);
  if (errors.length) throw new Error(`Chrome scoring errors: ${JSON.stringify(errors.slice(0, 3))}`);
  const deltas = [];
  let decisionMatches = 0;
  let fakeCorrect = 0;
  let realCorrect = 0;
  let fakeCount = 0;
  let realCount = 0;
  let referenceFakeCorrect = 0;
  let referenceRealCorrect = 0;
  for (const row of chromeRows) {
    const referenceRow = Number.isInteger(row.referenceIndex)
      ? reference.rows[row.referenceIndex]
      : referenceByFile.get(row.file);
    if (!referenceRow) throw new Error(`Missing Python reference: ${row.file}`);
    if (
      row.identitySource &&
      (referenceRow.source !== row.identitySource || referenceRow.origId !== row.identityOrigId)
    ) {
      throw new Error(`Reference identity mismatch: ${row.file}`);
    }
    const referenceScore = referenceRow.score ?? referenceRow.candidateScore;
    if (!Number.isFinite(referenceScore)) throw new Error(`Invalid Python reference: ${row.file}`);
    const referenceDecision = referenceRow.decision ?? referenceScore >= 0.65;
    const chromeDecision = row.score >= 0.65;
    deltas.push(Math.abs(row.score - referenceScore));
    if (chromeDecision === referenceDecision) decisionMatches += 1;
    if (row.label === 1) {
      fakeCount += 1;
      if (chromeDecision) fakeCorrect += 1;
      if (referenceDecision) referenceFakeCorrect += 1;
    } else {
      realCount += 1;
      if (!chromeDecision) realCorrect += 1;
      if (!referenceDecision) referenceRealCorrect += 1;
    }
  }
  deltas.sort((left, right) => left - right);
  const fakeRecall = fakeCorrect / fakeCount;
  const realRecall = realCorrect / realCount;
  const referenceFakeRecall = referenceFakeCorrect / fakeCount;
  const referenceRealRecall = referenceRealCorrect / realCount;
  const referenceBalancedAccuracy = (referenceFakeRecall + referenceRealRecall) / 2;
  const balancedAccuracy = (fakeRecall + realRecall) / 2;
  const report = {
    extensionId,
    offlineBeforeInference: true,
    images: chromeRows.length,
    backend: [...new Set(chromeRows.map((row) => row.backend))],
    decisionMatches,
    decisionParity: decisionMatches / chromeRows.length,
    minimumDecisionParity,
    maximumBalancedAccuracyDrop,
    scoreDelta: {
      median: deltas[Math.floor(deltas.length / 2)],
      p95: deltas[Math.floor(deltas.length * 0.95)],
      max: deltas.at(-1),
    },
    metrics: {
      fakeRecall,
      realRecall,
      balancedAccuracy,
    },
    referenceMetrics: {
      fakeRecall: referenceFakeRecall,
      realRecall: referenceRealRecall,
      balancedAccuracy: referenceBalancedAccuracy,
      balancedAccuracyDelta: balancedAccuracy - referenceBalancedAccuracy,
    },
    rows: chromeRows,
  };
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ ...report, rows: null }, null, 2));

  if (report.decisionParity < minimumDecisionParity) {
    throw new Error(
      `Python/Chrome decision parity ${decisionMatches}/${chromeRows.length} below ${minimumDecisionParity}`,
    );
  }
  if (balancedAccuracy < referenceBalancedAccuracy - maximumBalancedAccuracyDrop) {
    throw new Error(
      `Chrome balanced accuracy ${balancedAccuracy} dropped more than ${maximumBalancedAccuracyDrop} from reference ${referenceBalancedAccuracy}`,
    );
  }
} finally {
  await browser.close();
  await rm(profile, { recursive: true, force: true });
  await rm(staging, { recursive: true, force: true });
}
