# E8 Chrome-native external audit preregistration

Date: 2026-08-16
Role: deployment-backend audit after the E8 head, graph, and cutoff were frozen

## Question

The 26-fixture audit showed that CPU ONNX Runtime and Chrome WebGPU are not decision-equivalent
for the existing FP16 graph. The organizer evaluates a Chrome extension, so this separate audit
asks whether the already-frozen E8 candidate actually satisfies the accuracy and false-positive
requirements in its deployment backend.

This is not a repair or a second model-selection pass. No candidate, weight, threshold,
preprocessing rule, delivery transform, or acceptance gate may change after this file is written.

## Frozen inputs

- baseline model SHA-256:
  `460cde260bdb5a476a2b972bbf1471bf9563866da7caabf3b2cfa72950e65aab`
- E8 candidate SHA-256:
  `36e9799c412b8145c320401f56484154a77157f3177fccf0ffadab632d2357e1`
- E8 head SHA-256:
  `0a51f4c634c2fb582b1202ae4c5667f5d154195a00779e84702361b16f34a2be`
- threshold: `0.65`
- dataset: `TheKernel01/Tiny-GenImage`
- dataset revision: `6fe130484ab982d389a3b3094be38111757ecba3`
- external source shard: `data/validation-00001-of-00004.parquet`
- source shard SHA-256:
  `24d0169086b7398327383a4c2075d551fc663452602f73b3410483529a1d3bbb`
- materialized external manifest SHA-256:
  `d600bf46051e5c20cf8d58b37494dbe3456e15efc170e7c0ccf8dd83642aface`
- rows: all 1,750 external rows, 875 AI and 875 real, with zero exact-hash overlap with the
  development role
- Chrome: installed Google Chrome `151.0.7922.138`, because the repository's downloaded CFT 152
  bundle fails strict code-signature verification before extension loading

The prior CPU external result has already been observed. It may be used only as a frozen
reference, not to choose or alter anything in this audit.

## Exact deliveries

Use all rows under each deterministic delivery:

- clean: original image bytes;
- web: longest side at most 768 with Pillow bilinear resizing, then a single JPEG quality-60
  encode;
- hard: longest side at most 512 with Pillow bilinear resizing, then a single JPEG quality-40
  encode.

Chrome then applies the production official preprocessing: Pillow-compatible bicubic short-side
440, center crop 384, ImageNet normalization. Materialized transform bytes and hashes are recorded
before browser scoring.

## Execution

For each delivery, score the same 1,750 materialized files twice in isolated clean profiles:

1. current packaged baseline extension;
2. temporary packaged extension containing the frozen E8 candidate.

Each browser run is offline before inference and reports only `webgpu`. Runs are serial; there is
never more than one scoring browser. CPU-reference parity is recorded as a diagnostic but is not
an acceptance gate because the earlier preregistered audit already disproved backend identity.

The frozen 600-image holdout and Proofmark reserved validation shard are not opened.

## Locked acceptance gates

The E8 deployment path passes only if all are true:

- all 5,250 baseline and all 5,250 candidate rows are finite, error-free, and backend `webgpu`;
- identity, label, and materialized-file hashes match across baseline and candidate;
- on every delivery candidate balanced accuracy is at least `0.80`;
- on every delivery candidate real recall is at least `0.90`;
- candidate AI recall never regresses versus baseline Chrome;
- candidate score is never below its paired baseline Chrome score by more than `1e-7`;
- candidate balanced-accuracy gain versus baseline Chrome is at least `+0.03` clean and
  `+0.08` on both web and hard;
- every candidate warm run, excluding its first model-loading image, has median at most `80 ms`
  and p95 at most `100 ms`;
- rerunning one fixed candidate row in a fresh final smoke produces the same decision and no
  runtime diagnostic.

Passing proves deployment-backend generalization only within this older-generator/ImageNet-like
external corpus. Modern-generator and difficult real-photo specificity remain independent gates.
