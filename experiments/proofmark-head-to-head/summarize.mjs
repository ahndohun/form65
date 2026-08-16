import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const paths = {
  materialization: resolve(import.meta.dirname, 'materialization.json'),
  proofmarkClean: resolve(import.meta.dirname, 'proofmark-clean.json'),
  proofmarkWeb: resolve(import.meta.dirname, 'proofmark-web.json'),
  form65Clean: resolve(import.meta.dirname, 'form65-clean.json'),
  form65Web: resolve(import.meta.dirname, 'form65-web.json'),
  publicClean: '/private/tmp/form65-proofmark/benchmark-results/webwild-v3-sealed-original.json',
  publicWeb: '/private/tmp/form65-proofmark/benchmark-results/webwild-v3-sealed-web.json',
};
const loaded = Object.fromEntries(
  await Promise.all(Object.entries(paths).map(async ([key, path]) => [key, JSON.parse(await readFile(path, 'utf8'))])),
);

const clean = compareView('clean', loaded.proofmarkClean, loaded.form65Clean, loaded.publicClean);
const web = compareView('web', loaded.proofmarkWeb, loaded.form65Web, loaded.publicWeb);
const materialization = loaded.materialization;
const identities = new Set(materialization.rows.map((row) => `${row.label}:${row.sourceRow}:${row.sourceSha256}`));
const rowIdentityAudit = {
  rows: materialization.rows.length,
  uniqueIdentities: identities.size,
  allSourceHashesUnique: new Set(materialization.rows.map((row) => row.sourceSha256)).size === materialization.rows.length,
  cleanProofmarkRows: loaded.proofmarkClean.rows.length,
  cleanForm65Rows: loaded.form65Clean.rows.length,
  webProofmarkRows: loaded.proofmarkWeb.rows.length,
  webForm65Rows: loaded.form65Web.rows.length,
  materializationIdentitySha256: materialization.identitySha256,
};
const rowIdentityPass = [
  rowIdentityAudit.rows,
  rowIdentityAudit.uniqueIdentities,
  rowIdentityAudit.cleanProofmarkRows,
  rowIdentityAudit.cleanForm65Rows,
  rowIdentityAudit.webProofmarkRows,
  rowIdentityAudit.webForm65Rows,
].every((value) => value === 1749) && rowIdentityAudit.allSourceHashesUnique;
const gates = [
  gate('all rows finite WebGPU offline', [clean, web].every((view) => view.form65CompletenessPass)),
  gate('FORM/65 BA strictly exceeds Proofmark on clean and web', clean.balancedAccuracyDelta > 0 && web.balancedAccuracyDelta > 0),
  gate('FORM/65 real recall >= 90% on clean and web', clean.form65.realRecall >= 0.9 && web.form65.realRecall >= 0.9),
  gate('FORM/65 AI recall >= 90% on clean and web', clean.form65.aiRecall >= 0.9 && web.form65.aiRecall >= 0.9),
  gate('FORM/65 worst AI generator >= 75% clean and >= 70% web', clean.form65.worstGeneratorAiRecall >= 0.75 && web.form65.worstGeneratorAiRecall >= 0.7),
  gate('FORM/65 warm median <= 80ms and p95 <= 100ms', [clean, web].every((view) => view.form65.medianMs <= 80 && view.form65.p95Ms <= 100)),
  gate('reproduced Proofmark metrics within 0.1 percentage point', clean.proofmarkReproductionMaxDelta <= 0.001 && web.proofmarkReproductionMaxDelta <= 0.001),
  gate('paired row identity and byte materialization audit', rowIdentityPass),
];

const report = {
  experiment: 'FORM65-E8-vs-Proofmark-v3-locked-direct-head-to-head',
  generatedAt: new Date().toISOString(),
  threshold: 0.65,
  candidateModelSha256: '36e9799c412b8145c320401f56484154a77157f3177fccf0ffadab632d2357e1',
  proofmarkModelSha256: 'ed17ceb332bef84d0adcc2fa537eef85ed3ac6fb32c30393c326321fbbe54683',
  sourceParquetSha256: materialization.source.parquetSha256,
  lockedManifestSha256: materialization.lockedManifestSha256,
  materializationIdentitySha256: materialization.identitySha256,
  rowIdentityAudit,
  views: { clean, web },
  gates,
  passed: gates.every((item) => item.passed),
  conclusion: 'A loss rejects E8. This exposed shard is diagnostic-only for all future candidates and may not be used for tuning or candidate selection.',
};
await writeFile(resolve(import.meta.dirname, 'result.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ passed: report.passed, gates, clean: concise(clean), web: concise(web) }, null, 2));

function compareView(name, proofmark, form65, published) {
  const proofmarkByIdentity = new Map();
  for (const row of proofmark.rows) {
    const identity = identityFromFile(row.expected, row.file);
    if (proofmarkByIdentity.has(identity)) throw new Error(`Duplicate Proofmark identity: ${identity}`);
    proofmarkByIdentity.set(identity, row);
  }
  const form65ByIdentity = new Map(form65.rows.map((row) => [`${row.label}:${row.sourceRow}`, row]));
  if (proofmarkByIdentity.size !== 1749 || form65ByIdentity.size !== 1749) throw new Error(`${name} identity cardinality mismatch`);
  const paired = [];
  for (const [identity, proofmarkRow] of proofmarkByIdentity) {
    const form65Row = form65ByIdentity.get(identity);
    if (!form65Row) throw new Error(`${name} missing FORM/65 row: ${identity}`);
    paired.push({
      label: proofmarkRow.expected,
      proofmarkCorrect: proofmarkRow.predicted === proofmarkRow.expected,
      form65Correct: (form65Row.score >= 0.65 ? 'ai' : 'real') === proofmarkRow.expected,
    });
  }
  const proofmarkMetrics = normalizedProofmarkMetrics(proofmark.metrics);
  const publishedMetrics = normalizedProofmarkMetrics(published.metrics);
  const form65Metrics = form65.metrics;
  const bootstrap = stratifiedBootstrap(paired, 20_000, name === 'clean' ? 65001 : 65002);
  return {
    images: paired.length,
    proofmark: proofmarkMetrics,
    form65: {
      aiRecall: form65Metrics.aiRecall,
      realRecall: form65Metrics.realRecall,
      balancedAccuracy: form65Metrics.balancedAccuracy,
      worstGeneratorAiRecall: form65.worstGeneratorAiRecall,
      medianMs: form65.warmLatencyMs.median,
      p95Ms: form65.warmLatencyMs.p95,
    },
    balancedAccuracyDelta: form65Metrics.balancedAccuracy - proofmarkMetrics.balancedAccuracy,
    pairedBalancedAccuracyDeltaBootstrap95: bootstrap,
    proofmarkReproductionMaxDelta: Math.max(
      Math.abs(proofmarkMetrics.aiRecall - publishedMetrics.aiRecall),
      Math.abs(proofmarkMetrics.realRecall - publishedMetrics.realRecall),
      Math.abs(proofmarkMetrics.balancedAccuracy - publishedMetrics.balancedAccuracy),
    ),
    form65CompletenessPass: form65.images === 1749 && form65.errors === 0
      && form65.offlineBeforeInference === true && form65.backend.length === 1 && form65.backend[0] === 'webgpu',
  };
}

function normalizedProofmarkMetrics(metrics) {
  return {
    aiRecall: metrics.sensitivity,
    realRecall: metrics.specificity,
    balancedAccuracy: metrics.balancedAccuracy,
  };
}

function identityFromFile(label, file) {
  const sourceRow = file.match(/source-(\d+)/)?.[1];
  if (!sourceRow) throw new Error(`Missing source row in ${file}`);
  return `${label}:${sourceRow}`;
}

function stratifiedBootstrap(rows, iterations, seed) {
  const byLabel = {
    ai: rows.filter((row) => row.label === 'ai'),
    real: rows.filter((row) => row.label === 'real'),
  };
  const random = mulberry32(seed);
  const values = [];
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    let delta = 0;
    for (const label of ['ai', 'real']) {
      const group = byLabel[label];
      let labelDelta = 0;
      for (let index = 0; index < group.length; index += 1) {
        const row = group[Math.floor(random() * group.length)];
        labelDelta += Number(row.form65Correct) - Number(row.proofmarkCorrect);
      }
      delta += labelDelta / group.length / 2;
    }
    values.push(delta);
  }
  values.sort((left, right) => left - right);
  return {
    iterations,
    seed,
    lower: values[Math.floor(iterations * 0.025)],
    upper: values[Math.floor(iterations * 0.975)],
  };
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function gate(name, passed) {
  return { name, passed };
}

function concise(view) {
  return {
    proofmarkBalancedAccuracy: view.proofmark.balancedAccuracy,
    form65BalancedAccuracy: view.form65.balancedAccuracy,
    delta: view.balancedAccuracyDelta,
    bootstrap95: view.pairedBalancedAccuracyDeltaBootstrap95,
  };
}
