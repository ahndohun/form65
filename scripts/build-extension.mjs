import { createHash } from "node:crypto";
import { cp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = join(root, "dist");
const modelSource = resolve(
  process.env.FORM65_MODEL_PATH || join(root, "models", "form65-promotion.fp16.onnx"),
);
const expectedModelSha = "36e9799c412b8145c320401f56484154a77157f3177fccf0ffadab632d2357e1";
// The WebGPU EP uses ORT's WASM runtime for graph orchestration and CPU-only
// kernels.  This is not a second inference provider or a fallback path.
const runtimeFiles = [
  "ort.webgpu.bundle.min.mjs",
  "ort-wasm-simd-threaded.jsep.mjs",
  "ort-wasm-simd-threaded.jsep.wasm",
];

const modelBytes = await readFile(modelSource).catch(() => {
  throw new Error(
    `Missing model: ${modelSource}\nSet FORM65_MODEL_PATH to the verified FP16 candidate.`,
  );
});
const modelSha = createHash("sha256").update(modelBytes).digest("hex");
if (modelSha !== expectedModelSha) {
  throw new Error(`Model SHA-256 mismatch: expected ${expectedModelSha}, got ${modelSha}`);
}

await rm(output, { recursive: true, force: true });
await cp(join(root, "extension"), output, { recursive: true });
await cp(join(root, "LICENSE"), join(output, "LICENSE"));
await cp(join(root, "THIRD_PARTY_NOTICES.md"), join(output, "THIRD_PARTY_NOTICES.md"));
await cp(join(root, "third_party"), join(output, "third_party"), { recursive: true });
await mkdir(join(output, "vendor"), { recursive: true });
await mkdir(join(output, "model"), { recursive: true });

for (const file of runtimeFiles) {
  await cp(join(root, "node_modules", "onnxruntime-web", "dist", file), join(output, "vendor", file));
}
await writeFile(join(output, "model", "model.onnx"), modelBytes);
await writeFile(
  join(output, "model", "model.json"),
  `${JSON.stringify(
    {
      sha256: modelSha,
      threshold: 0.65,
      backend: "webgpu",
      input: [1, 3, 384, 384],
      preprocessing: "Pillow bicubic short-side 440, center crop 384, ImageNet normalization",
      output: "sigmoid(logit)",
    },
    null,
    2,
  )}\n`,
);

const modelSize = (await stat(join(output, "model", "model.onnx"))).size;
console.log(`Built ${output}`);
console.log(`Model ${(modelSize / 1e6).toFixed(1)} MB · ${modelSha}`);
