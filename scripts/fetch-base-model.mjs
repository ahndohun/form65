import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = join(root, "models", "sieve-ft1.fp16.onnx");
const url =
  "https://github.com/Phineas1500/sieve-ai-image-detector/releases/download/v0.1.0/ft1_best_fp16.onnx";
const expectedSha = "87277637277f7d4f82222f0aaf1b4b114132ca13e5e4f02f71a65693e9606aed";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

const existing = await readFile(output).catch(() => null);
if (existing) {
  const actual = sha256(existing);
  if (actual !== expectedSha) {
    throw new Error(`Existing base model SHA-256 mismatch: expected ${expectedSha}, got ${actual}`);
  }
  console.log(`Verified ${output}\nSHA-256 ${actual}`);
  process.exit(0);
}

console.log(`Downloading the pinned Sieve base model from ${url}`);
const response = await fetch(url, { redirect: "follow" });
if (!response.ok) throw new Error(`Model download failed: HTTP ${response.status}`);
const bytes = Buffer.from(await response.arrayBuffer());
const actual = sha256(bytes);
if (actual !== expectedSha) {
  throw new Error(`Downloaded base model SHA-256 mismatch: expected ${expectedSha}, got ${actual}`);
}

await mkdir(dirname(output), { recursive: true });
await writeFile(output, bytes);
console.log(`Wrote ${output}\nSHA-256 ${actual}`);
