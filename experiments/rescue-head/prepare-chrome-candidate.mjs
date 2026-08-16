import { createHash } from "node:crypto";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const experimentRoot = resolve(import.meta.dirname);
const repositoryRoot = resolve(experimentRoot, "../..");
const candidatePath = resolve(
  process.env.FORM65_E8_CANDIDATE || "/private/tmp/form65-e8-candidate-v2.onnx",
);
const extensionPath = resolve(
  process.env.FORM65_E8_EXTENSION || "/private/tmp/form65-e8-chrome-extension",
);
const datasetPath = resolve(
  process.env.FORM65_E8_PARITY_DATASET || "/private/tmp/form65-e8-parity-dataset",
);
const expectedCandidateSha =
  "36e9799c412b8145c320401f56484154a77157f3177fccf0ffadab632d2357e1";

const fixedFiles = [
  ...Array.from({ length: 18 }, (_, index) => ({
    name: `ai-${String(index + 1).padStart(2, "0")}.jpg`,
    label: "ai",
  })),
  { name: "real-bears.jpg", label: "real" },
  { name: "real-earth-converted.jpg", label: "real" },
  { name: "real-dog.jpg", label: "real" },
  { name: "real-river.jpg", label: "real" },
  { name: "real-mountains.jpg", label: "real" },
  { name: "real-pug.jpg", label: "real" },
  { name: "real-waterfall.jpg", label: "real" },
  { name: "real-mountainlake.jpg", label: "real" },
];

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

const candidateBytes = await readFile(candidatePath);
const candidateSha = sha256(candidateBytes);
if (candidateSha !== expectedCandidateSha) {
  throw new Error(`candidate SHA mismatch: expected ${expectedCandidateSha}, got ${candidateSha}`);
}

await rm(extensionPath, { recursive: true, force: true });
await cp(join(repositoryRoot, "dist"), extensionPath, { recursive: true });
await writeFile(join(extensionPath, "model", "model.onnx"), candidateBytes);
const modelMetadataPath = join(extensionPath, "model", "model.json");
const modelMetadata = JSON.parse(await readFile(modelMetadataPath, "utf8"));
modelMetadata.sha256 = candidateSha;
modelMetadata.candidate = "E8 baseline-negative linear rescue";
await writeFile(modelMetadataPath, `${JSON.stringify(modelMetadata, null, 2)}\n`);

await rm(datasetPath, { recursive: true, force: true });
await mkdir(join(datasetPath, "ai"), { recursive: true });
await mkdir(join(datasetPath, "real"), { recursive: true });
const manifest = [];
for (const fixture of fixedFiles) {
  const source = join(repositoryRoot, "release", "demo-assets", fixture.name);
  const bytes = await readFile(source);
  await cp(source, join(datasetPath, fixture.label, fixture.name));
  manifest.push({
    ...fixture,
    bytes: bytes.byteLength,
    sha256: sha256(bytes),
  });
}

const report = {
  experiment: "E8-packaged-chrome",
  role: "runtime parity only; not accuracy selection",
  candidatePath,
  candidateSha256: candidateSha,
  extensionPath,
  datasetPath,
  fixtures: {
    total: manifest.length,
    ai: manifest.filter((row) => row.label === "ai").length,
    real: manifest.filter((row) => row.label === "real").length,
    duplicateRealEarthSourceExcluded: true,
    contactSheetsExcluded: true,
    manifest,
  },
};
await writeFile(
  join(experimentRoot, "chrome-prepare-result.json"),
  `${JSON.stringify(report, null, 2)}\n`,
);
console.log(JSON.stringify({ ...report, fixtures: { ...report.fixtures, manifest: null } }, null, 2));
