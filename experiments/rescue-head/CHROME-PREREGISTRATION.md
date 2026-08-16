# E8 packaged Chrome/WebGPU preregistration

Date: 2026-08-16
Role: runtime parity and behavior audit only; no model selection

## Frozen candidate

- candidate graph: `/private/tmp/form65-e8-candidate-v2.onnx`
- candidate SHA-256: `36e9799c412b8145c320401f56484154a77157f3177fccf0ffadab632d2357e1`
- frozen head SHA-256: `0a51f4c634c2fb582b1202ae4c5667f5d154195a00779e84702361b16f34a2be`
- threshold: `0.65`
- graph change: the already-computed 1,153 features feed one FP32 linear `Gemm`; `Max`
  with the existing logit makes the branch promotion-only.

No weight, cutoff, preprocessing rule, backend, or threshold may change after this file is
written. A failure rejects the current candidate runtime path; the 26 fixtures must not be used
to tune the model.

## Fixed parity fixtures

Use the 26 individual non-contact-sheet files already used for runtime QA:

- `release/demo-assets/ai-01.jpg` through `ai-18.jpg`;
- eight real files used by `release/demo-probe-page.html`, including
  `real-earth-converted.jpg` and excluding its duplicate source `real-earth.jpg`.

These files are not an accuracy holdout. They only probe Python CPU versus packaged Chrome
WebGPU numerical behavior. The reference path is the exact `bench/score-files.py` official clean
preprocessing and the frozen candidate graph.

## Execution

1. Verify the candidate SHA-256 before copying it.
2. Copy the current self-contained `dist/` to a temporary extension directory and replace only
   `model/model.onnx` plus the descriptive SHA in `model/model.json`.
3. Score the fixed fixtures with Python CPU and with a clean-profile Chrome installation of that
   unpacked temporary extension.
4. Set Chrome offline before inference so the packaged model/runtime/assets are the only
   dependencies.
5. Run an ordinary HTTP-page test with a clean profile, including a normal HTTP image, data/blob
   images, an iframe image, confidence badges, blur, and reversible reveal.
6. Run the below-viewport/server-shutdown test to exercise the byte-primed offline path.

Heavy browser runs are serial. The frozen 600-image holdout and Proofmark's reserved
`validation-00003-of-00004.parquet` are not opened.

## Locked gates

The candidate passes this phase only if all are true:

- candidate SHA matches the frozen value;
- 26/26 scores are finite and report backend `webgpu`;
- Python/Chrome decision parity is 26/26 at the fixed `0.65` line;
- Chrome balanced accuracy is no more than 0.5 percentage points below the Python reference
  on these parity fixtures;
- absolute score delta has p95 at most `0.05` and maximum at most `0.10`;
- excluding the first model-loading image, packaged candidate warm latency has median at most
  `80 ms` and p95 at most `100 ms`;
- the ordinary-page and offline-after-render flows complete with no runtime/page diagnostic,
  every eligible image receives a finite WebGPU score and badge, blur matches the 0.65 decision,
  and reveal restores the original blur state;
- no network request occurs after the explicit offline/server-shutdown gate.

Passing is evidence of packaged numerical and behavioral viability, not evidence of modern
generator or hard-real generalization. Those remain a separate source-disjoint audit.
