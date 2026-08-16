# FORM/65 model card

FORM/65 is one FP16 ViT-S/16 ONNX graph with a fixed 65% decision line. It has no metadata shortcut, lookup table, second model, or remote inference path.

## Model

- Base: Sieve `ft1_best_fp16.onnx`, initialized from Community Forensics and fine-tuned by Sieve on OpenFake.
- Base SHA-256: `87277637277f7d4f82222f0aaf1b4b114132ca13e5e4f02f71a65693e9606aed`.
- Shared features: raw base logit, CLS token, patch-token mean, and patch-token standard
  deviation: 1,153 values total.
- V1 promotion-head SHA-256:
  `d35d0284c2bfd39b2462610407e1785822f91b3658436d88a7c71f484e39acf8`.
- E8 standardized linear rescue-head SHA-256:
  `0a51f4c634c2fb582b1202ae4c5667f5d154195a00779e84702361b16f34a2be`.
- Final graph: 43,791,090 bytes; output `logit` only.
- Final graph SHA-256: `36e9799c412b8145c320401f56484154a77157f3177fccf0ffadab632d2357e1`.
- Input: RGB; Pillow-compatible bicubic resize of the short side to 440; center crop 384; ImageNet normalization.

## Decision rule

Let `t = logit(0.65)`, `b` be the raw Sieve logit, `h1` be the V1 token-head output,
and `h8` be the E8 standardized linear-head output:

```text
calibrated_base = b + 0.88
v1_promotion    = h1 - 1.265762217609761 + t
v1_logit        = max(calibrated_base, v1_promotion)
e8_rescue       = h8 - logit(0.9769309385597708) + t
final_logit     = max(v1_logit, e8_rescue)
score           = sigmoid(final_logit)
```

Both stages are promotion-only. E8 can raise a V1 score but cannot lower it. The scaler is folded
into E8's FP32 weight and bias, and both heads reuse the same frozen ViT features. Production
still makes one model call and one ViT pass; E8 adds one 1,153-to-1 `Gemm` and one `Max`.

## Training and selection

The base weights were frozen. V1 candidate linear heads were fitted on grouped development slices
from MLLMGenSet, OpenFake, and WildRF using frozen ViT features. Selection used grouped five-fold
out-of-fold predictions and required improvement without regression on the named development
slices.

E8 was then fitted on 500 AI and 500 real rows from a pinned Tiny-GenImage train shard, with each
row's clean, web, and hard views kept in one of five deterministic folds. A single linear rescue
beat the preregistered MLP alternative and passed a label-permutation negative control. E8 has
1,154 trainable scalar parameters; there is no model ensemble or second image view at inference.

The E8 head, cutoff, graph, preprocessing, and 0.65 line were frozen before its independent
1,750-image Chrome external audit and modern-generator audit. No value changed after those results.

## Evaluation

On the independent 1,750-image external shard, actual packaged offline Chrome WebGPU balanced
accuracy was 96.86% clean, 91.26% web, and 88.91% hard. Gains over the previous graph were
+5.83, +17.03, and +17.20 percentage points. E8 real recall was 96.34%, 95.09%, and 92.23%.
All 5,250 E8 scores were finite WebGPU results.

On the exact 1,749-image bytes in Proofmark's public locked release, E8 scored 96.91% clean and
89.42% web stress. Proofmark reproduced at 94.57% and 91.42%. E8 therefore wins that clean slice
but not the matched web slice. This comparison is not used to tune E8.

## Limits

- The independent external shard contains older generator families and ImageNet-like real images;
  it cannot represent every generator, camera pipeline, or organizer-private test.
- Promotion raises AI recall by accepting more false positives. Against the previous graph, E8
  real recall fell by 0.69, 1.14, and 2.63 points on external clean, web, and hard views.
- On Proofmark's matched web stress, E8 real recall was 88.80% and ADM AI recall was 62.40%.
  The public competitor was stronger on that delivery distribution.
- Transparent PNGs can differ between Pillow RGB conversion and browser Canvas semantics when hidden RGB exists under zero alpha.
- Production requires Chrome WebGPU. ONNX Runtime's packaged WASM helper is required by its WebGPU runtime, but no WASM execution-provider fallback is configured.
- To survive a later offline transition without altering pixels, far HTTP images can be fetched
  once into a bounded volatile compressed-byte LRU before viewport analysis. The page request
  and extension request are separate: a changing URL can return different bytes, while an
  oversize, authenticated, one-time, or evicted resource can miss the retained-byte path.
  A retained entry is deleted only after a successful score, so a bounded retry can reuse it
  after a transient model/session failure.
- The score is a local screening signal, not proof of authorship or provenance. Screenshots, severe crops, collages, adversarial edits, and unseen generators can shift performance.
