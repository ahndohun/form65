# FORM/65 model card

FORM/65 is one FP16 ViT-S/16 ONNX graph with a fixed 65% decision line. It has no metadata shortcut, lookup table, second model, or remote inference path.

## Model

- Base: Sieve `ft1_best_fp16.onnx`, initialized from Community Forensics and fine-tuned by Sieve on OpenFake.
- Base SHA-256: `87277637277f7d4f82222f0aaf1b4b114132ca13e5e4f02f71a65693e9606aed`.
- Added operation: one frozen linear head over the raw base logit, CLS token, patch-token mean, and patch-token standard deviation: 1,153 inputs total.
- Promotion-head SHA-256: `d35d0284c2bfd39b2462610407e1785822f91b3658436d88a7c71f484e39acf8`.
- Final graph: 43,786,037 bytes; output `logit` only.
- Final graph SHA-256: `460cde260bdb5a476a2b972bbf1471bf9563866da7caabf3b2cfa72950e65aab`.
- Input: RGB; Pillow-compatible bicubic resize of the short side to 440; center crop 384; ImageNet normalization.

## Decision rule

Let `t = logit(0.65)`, `b` be the raw Sieve logit, and `h` be the linear token-head output:

```text
calibrated_base = b + 0.88
promotion       = h - 1.265762217609761 + t
final_logit     = max(calibrated_base, promotion)
score           = sigmoid(final_logit)
```

This is promotion-only. If calibrated Sieve already places an image at or above 65%, `max` makes that positive decision immutable. The head can only promote a base-negative image; it cannot demote a base-positive image. The rule is embedded in the same ONNX graph, so production still makes one model call and one ViT pass.

## Training and selection

The base weights were frozen. Candidate linear heads were fitted on grouped development slices from MLLMGenSet, OpenFake, and WildRF using frozen ViT features. Selection used grouped five-fold out-of-fold predictions and required improvement on MLLMGenSet without regression on every external clean, web, and hard slice. The deployed robust head added a further minimum half-point external-development margin.

Two independently fitted distribution heads were collapsed algebraically into the single 1,153-weight head distributed here. There is no ensemble at inference.

The final head, gate, base bias, preprocessing, and 0.65 line were then frozen. A one-way final test used untouched GPT-4o and Open Images data after duplicate auditing; no value was changed after opening those results. The checked-in head retains its pretest `finalHoldoutRequired` marker by design, while [BENCHMARK.md](BENCHMARK.md) records the completed pass.

## Evaluation

On the untouched 600-image final holdout, balanced accuracy was 93.50% clean, 82.67% under web delivery, and 78.17% under hard delivery. Gains over calibrated Sieve were +3.17, +4.67, and +6.33 percentage points respectively. Actual offline Chrome WebGPU inference matched 597/600 Python decisions and reached 93.33% clean balanced accuracy.

## Limits

- The 600-image holdout is independent of model selection but cannot represent every generator, camera pipeline, or organizer-private test.
- Promotion raises AI recall by accepting more false positives. Real recall fell by 4.67, 4.33, and 4.67 points on the clean, web, and hard holdouts.
- Transparent PNGs can differ between Pillow RGB conversion and browser Canvas semantics when hidden RGB exists under zero alpha.
- Production requires Chrome WebGPU. ONNX Runtime's packaged WASM helper is required by its WebGPU runtime, but no WASM execution-provider fallback is configured.
- To survive a later offline transition without altering pixels, far HTTP images can be fetched
  once into a bounded volatile compressed-byte LRU before viewport analysis. The page request
  and extension request are separate: a changing URL can return different bytes, while an
  oversize, authenticated, one-time, or evicted resource can miss the retained-byte path.
  A retained entry is deleted only after a successful score, so a bounded retry can reuse it
  after a transient model/session failure.
- The score is a local screening signal, not proof of authorship or provenance. Screenshots, severe crops, collages, adversarial edits, and unseen generators can shift performance.
