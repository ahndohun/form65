import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { link, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';

const [sourceRootArg, lockedManifestArg, outputRootArg, auditPathArg] = process.argv.slice(2);
if (!sourceRootArg || !lockedManifestArg || !outputRootArg || !auditPathArg) {
  throw new Error('Usage: node materialize_locked.mjs <all-1750> <locked-manifest> <output-root> <audit-json>');
}

const sourceRoot = resolve(sourceRootArg);
const lockedManifestPath = resolve(lockedManifestArg);
const outputRoot = resolve(outputRootArg);
const auditPath = resolve(auditPathArg);
const proofmarkRequire = createRequire('/private/tmp/form65-proofmark/package.json');
const sharp = proofmarkRequire('sharp');
const locked = JSON.parse(await readFile(lockedManifestPath, 'utf8'));
const sourceFiles = await collectFiles(sourceRoot);
const sourceByKey = new Map();

for (const path of sourceFiles) {
  const label = path.split(/[\\/]/).includes('ai') ? 'ai' : path.split(/[\\/]/).includes('real') ? 'real' : null;
  const sourceRow = basename(path).match(/source-(\d+)/)?.[1];
  if (!label || !sourceRow) continue;
  const key = `${label}:${sourceRow}`;
  if (sourceByKey.has(key)) throw new Error(`Duplicate extracted source key: ${key}`);
  sourceByKey.set(key, path);
}

if (sourceByKey.size !== 1750) throw new Error(`Expected 1750 extracted sources, got ${sourceByKey.size}`);
if (locked.rows.length !== 1749 || locked.variants.length !== 1749) {
  throw new Error(`Unexpected lock cardinality: ${locked.rows.length} rows / ${locked.variants.length} variants`);
}

const variantBySha = new Map(locked.variants.map((variant) => [variant.baseSha256, variant]));
const auditRows = [];

for (const row of locked.rows) {
  const key = `${row.label}:${row.sourceRow}`;
  const source = sourceByKey.get(key);
  if (!source) throw new Error(`Missing extracted source: ${key}`);
  const sourceBytes = await readFile(source);
  const sourceSha256 = sha256(sourceBytes);
  if (sourceSha256 !== row.sha256) throw new Error(`Source SHA mismatch for ${key}: ${sourceSha256}`);
  const metadata = await sharp(sourceBytes).metadata();
  if (metadata.width !== row.width || metadata.height !== row.height || metadata.format !== row.format) {
    throw new Error(`Source metadata mismatch for ${key}`);
  }

  const originalPath = resolve(outputRoot, row.relativePath);
  await mkdir(resolve(originalPath, '..'), { recursive: true });
  await link(source, originalPath).catch(async (error) => {
    if (error.code !== 'EEXIST') throw error;
    const existingSha256 = sha256(await readFile(originalPath));
    if (existingSha256 !== row.sha256) throw new Error(`Existing destination SHA mismatch for ${key}`);
  });

  const variant = variantBySha.get(row.sha256);
  if (!variant) throw new Error(`Missing locked web variant for ${row.sha256}`);
  if (variant.label !== row.label || variant.domain !== row.domain) throw new Error(`Variant identity mismatch for ${key}`);
  const webPath = resolve(outputRoot, variant.relativePath);
  await mkdir(resolve(webPath, '..'), { recursive: true });
  const transformation = await createWebVariant(sharp, originalPath, webPath, row);
  if (transformation !== variant.transformation) {
    throw new Error(`Transformation mismatch for ${key}: ${transformation} !== ${variant.transformation}`);
  }
  const webBytes = await readFile(webPath);
  const webMetadata = await sharp(webBytes).metadata();
  auditRows.push({
    label: row.label,
    domain: row.domain,
    sourceRow: row.sourceRow,
    sourceSha256: row.sha256,
    width: row.width,
    height: row.height,
    format: row.format,
    originalRelativePath: row.relativePath,
    webRelativePath: variant.relativePath,
    transformation,
    webSha256: sha256(webBytes),
    webWidth: webMetadata.width,
    webHeight: webMetadata.height,
    webFormat: webMetadata.format
  });
}

if (auditRows.length !== 1749 || new Set(auditRows.map((row) => row.sourceSha256)).size !== 1749) {
  throw new Error('Materialized audit rows are incomplete or not identity-unique.');
}

const audit = {
  version: 1,
  source: {
    dataset: 'TheKernel01/Tiny-GenImage',
    revision: '6fe130484ab982d389a3b3094be38111757ecba3',
    parquet: 'data/validation-00003-of-00004.parquet',
    parquetSha256: 'e8efe734ebe1757d4995a763688ca91c5a2752edfea7f381708220d4c28b7ae2'
  },
  lockedManifestSha256: sha256(await readFile(lockedManifestPath)),
  proofmarkCommit: 'ef986acb51c9ed6768d512bfc76174070940458b',
  sharpVersion: sharp.versions.sharp,
  count: auditRows.length,
  identitySha256: sha256(Buffer.from(auditRows.map((row) => `${row.sourceSha256}:${row.webSha256}`).sort().join('\n'))),
  rows: auditRows
};
await mkdir(resolve(auditPath, '..'), { recursive: true });
await writeFile(auditPath, `${JSON.stringify(audit, null, 2)}\n`);
console.log(JSON.stringify({ count: audit.count, identitySha256: audit.identitySha256, sharpVersion: audit.sharpVersion }, null, 2));

async function createWebVariant(sharpFactory, source, destination, row) {
  const selector = Number.parseInt(row.sha256.slice(0, 2), 16) % 4;
  const base = sharpFactory(source).rotate();
  let pipeline;
  let transformation;
  if (selector === 0) {
    pipeline = base.jpeg({ quality: 68, chromaSubsampling: '4:2:0' });
    transformation = 'jpeg-q68';
  } else if (selector === 1) {
    pipeline = base.resize({ width: Math.max(96, Math.round(row.width * 0.62)), withoutEnlargement: true }).webp({ quality: 72 });
    transformation = 'downscale-webp-q72';
  } else if (selector === 2) {
    const cropWidth = Math.max(96, Math.floor(row.width * 0.88));
    const cropHeight = Math.max(96, Math.floor(row.height * 0.88));
    pipeline = base.extract({
      left: Math.max(0, Math.floor((row.width - cropWidth) / 2)),
      top: Math.max(0, Math.floor((row.height - cropHeight) / 2)),
      width: Math.min(row.width, cropWidth),
      height: Math.min(row.height, cropHeight)
    }).jpeg({ quality: 80 });
    transformation = 'center-crop-88-jpeg-q80';
  } else {
    pipeline = base.blur(0.45).jpeg({ quality: 74, chromaSubsampling: '4:2:0' });
    transformation = 'light-blur-jpeg-q74';
  }
  await pipeline.toFile(destination);
  return transformation;
}

async function collectFiles(root) {
  const entries = await readdir(root, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = resolve(root, entry.name);
    if (entry.isDirectory()) files.push(...await collectFiles(path));
    else if (/\.(?:png|jpe?g|webp|avif)$/i.test(extname(entry.name))) files.push(path);
  }
  return files;
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}
