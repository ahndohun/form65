# FORM/65 E8 vs Proofmark direct head-to-head preregistration

Date: 2026-08-16
Status: frozen before downloading or opening the reserved source shard

## Question

On the exact 1,749-image original and deterministic web-stress bytes used for Proofmark's public
final result, does frozen FORM/65 E8 exceed Proofmark's balanced accuracy at the bounty's fixed
0.65 display threshold while preserving real recall and browser latency?

This is a one-way comparison. A loss rejects the current E8 submission candidate. The shard may
not be used to change E8's graph, head, threshold, preprocessing, delivery transform, or runtime.

## Frozen competitors

### FORM/65 E8

- candidate ONNX SHA-256:
  `36e9799c412b8145c320401f56484154a77157f3177fccf0ffadab632d2357e1`
- threshold: `0.65`
- extension runtime hashes:
  - `content.js`:
    `cc7f2b11fb73f1dcb2869ae8cbdef356767b4a8d9003ac2a06ab8339d8240a76`
  - `offscreen.js`:
    `a52f96a88670cb6c7c80049e674187e097cd4f28935e1792899ba6197954cf02`
- inference path: packaged Chrome WebGPU, Chrome offline before the first score
- preprocessing: production short-side 440, bicubic resize, center crop 384, ImageNet
  normalization

E8 was fixed before this shard was opened. It already passed its independent 1,750-image
clean/web/hard Chrome audit and the source-disjoint X-AIGD modern-generator Chrome audit.

### Proofmark

- official repository: `Dyno-man/Dino-ImageGen-Ext`
- remote `main`, re-fetched immediately before this lock:
  `ef986acb51c9ed6768d512bfc76174070940458b`
- production model: `Proofmark/proofmark-webwild-v3`, Q8 ONNX SHA-256
  `ed17ceb332bef84d0adcc2fa537eef85ed3ac6fb32c30393c326321fbbe54683`
- threshold: `0.65` after its published monotonic calibration
- public locked manifest SHA-256:
  `c82cbda08af9f074e62357fc3a60b8bfbb90ad7313258414ccd36922dbc0e320`
- public forensics implementation SHA-256:
  `caebca2f8a059ae65451c45afb527adbd2d03171f585674ff9d686f0de14b5c4`
- public benchmark runner SHA-256:
  `35d3dd48f9da0c11222827b602dfd737431b3e16c7bb0334b32bc97628217d89`
- public web-variant implementation SHA-256:
  `4d0ee981abb87fc2d825204b1c19067500c5772036a5863e1f897fc4a3f1c4c0`

Proofmark's published scores are known before this comparison: clean BA 94.569%, AI recall
95.995%, real recall 93.143%; web BA 91.425%, AI recall 93.593%, real recall 89.257%.

## Exact reserved data

- dataset: `TheKernel01/Tiny-GenImage`
- revision: `6fe130484ab982d389a3b3094be38111757ecba3`
- source: `data/validation-00003-of-00004.parquet`
- expected source SHA-256:
  `e8efe734ebe1757d4995a763688ca91c5a2752edfea7f381708220d4c28b7ae2`
- selection: exactly the 1,749 rows and source-row indices in Proofmark's locked manifest:
  874 AI, 875 real, seven AI generators
- original bytes: each extracted source SHA-256 must match the locked manifest
- web bytes: regenerate with the exact public selector and Sharp recipe, then verify row identity
  against Proofmark's published sealed-web result

No missing or mismatched row may be replaced. The comparison fails on incomplete extraction,
hash mismatch, or transform mismatch.

The separate 600-image FORM/65 final holdout remains sealed and is not part of this comparison.

## Execution and metrics

1. Verify the pinned Parquet hash before parsing.
2. Extract only locked manifest rows and verify label, generator, dimensions, format, and SHA-256.
3. Reproduce Proofmark's four public hash-selected transforms exactly:
   JPEG q68 4:2:0; 62% downscale WebP q72; centered 88% crop JPEG q80; light blur JPEG q74 4:2:0.
4. Run Proofmark's own Q8 JavaScript benchmark path on original and web bytes to reproduce its
   scores. This path is CPU/WASM-oriented and is reported separately from Chrome latency.
5. Run E8 on the identical original and web bytes through a fresh packaged Chrome profile,
   offline before inference, backend WebGPU.
6. Report AI recall, real recall, balanced accuracy, per-generator recall, paired correctness
   delta and bootstrap interval, and runtime for both.

## Frozen pass gates

E8 passes the direct comparison only if every condition holds:

1. all 1,749 original and 1,749 web rows produce finite E8 WebGPU scores with no error;
2. E8 balanced accuracy is strictly greater than the reproduced Proofmark balanced accuracy on
   both original and web bytes;
3. E8 real recall is at least 90% on both views;
4. E8 AI recall is at least 90% on both views;
5. E8 worst-generator recall is at least 75% on clean and 70% on web;
6. E8 warm median is at most 80 ms and p95 at most 100 ms on both views;
7. reproduced Proofmark metrics are within 0.1 percentage point of its checked-in public values;
8. a paired row-identity audit confirms both systems were scored on identical bytes.

Passing means E8 beats the strongest currently published competitor on that competitor's own
sealed distribution. It still cannot prove the organizer's private result or payment.
