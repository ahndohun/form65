# FORM/65 modern-generator paired audit — pass

Date: 2026-08-16
Decision: **E8 passed every preregistered modern-generator Chrome gate**

## What was actually tested

- Source: public fake rows from `Coxy7/X-AIGD`, revision
  `92180f32030507ab54a40d6f1b88f39d6cec8178`, `labeled_test`.
- Selection was frozen without image pixels, prompts, artifact labels, or detector outputs:
  50 complete UID groups across all thirteen generators plus 40 globally UID-disjoint extra
  rows per generator.
- Final sample: 1,170 images, 90 per generator, 570 UID clusters.
- Baseline and E8 used the same acquired bytes under clean/web/hard delivery.
- Each of the six runs used a fresh Chrome profile, put Chrome offline before inference, and
  invoked the packaged extension's WebGPU message path. Python scores did not decide the result.
- Fixed threshold: 0.65.

Integrity identities:

- metadata identity:
  `e5ba49d6f5802b310514d5ef6fc33df7b67b4686fcb3e0f222308c2b78b993ab`
- selection identity:
  `840a82d334857a4785c1f89aa25ac613a0f197d15c42ad60699b6abcc510e4fa`
- clean byte/pixel materialization identity:
  `6b95657b7d97e7621c8d358fb71511e9395f16523ff4811f0de9e3d8ec3b4f9b`
- web/hard byte/pixel materialization identity:
  `49bced712dcf625e43f822802577fe8cf6579188fb2e58887e5c9ce8f6d37177`
- clean payload: 160,658,264 bytes; 1,170/1,170 decoded dimensions matched metadata.

The first acquisition attempt rejected Hugging Face's valid `binary/octet-stream` transport
header before any image was retained. The materializer was amended to accept only `image/*` or
the two octet-stream media types and still require bounded download, complete Pillow decode,
exact dimensions, byte SHA-256, and RGB pixel SHA-256. No model result was available at that
point.

## Primary result

Because this audit is positive-only, these are **AI recall**, not balanced accuracy.

| Delivery | Baseline AI recall | E8 AI recall | E8 gain | E8 aggregate Wilson 95% | E8 worst generator |
| --- | ---: | ---: | ---: | ---: | ---: |
| Clean | 90.77% | **93.16%** | **+2.39 pp** | 91.57–94.47% | **81.11%** |
| Web | 86.07% | **89.66%** | **+3.59 pp** | 87.78–91.28% | **73.33%** |
| Hard | 83.93% | **88.80%** | **+4.87 pp** | 86.87–90.48% | **63.33%** |

Counts are equal by generator, so aggregate and generator-macro recall are identical. The E8
clean-to-hard macro loss was 4.36 pp, below the preregistered 20 pp ceiling.

UID-cluster bootstrap intervals for the candidate-minus-baseline recall effect were strictly
positive:

| Delivery | Cluster-weighted mean gain | UID-cluster bootstrap 95% |
| --- | ---: | ---: |
| Clean | +2.00 pp | **+1.00 to +3.16 pp** |
| Web | +3.81 pp | **+2.38 to +5.41 pp** |
| Hard | +5.63 pp | **+3.86 to +7.54 pp** |

The cluster-weighted means differ slightly from row-weighted gains because 50 UIDs contain
thirteen paired rows while 520 extra UIDs contain one row.

## Generator result

| Generator | E8 clean | E8 web | E8 hard |
| --- | ---: | ---: | ---: |
| FLUX.1-dev iPhonePhoto | 90.00% | 84.44% | 81.11% |
| FLUX.1-dev | 98.89% | 93.33% | 93.33% |
| HYDiT 1.2 | 98.89% | 98.89% | 98.89% |
| Infinity | 100.00% | 100.00% | 98.89% |
| Lumina-Next | 100.00% | 100.00% | 96.67% |
| PixArt-alpha | 100.00% | 100.00% | 100.00% |
| SDXL 1.0 | 100.00% | 100.00% | 98.89% |
| SDXL realism engine | 96.67% | 93.33% | 94.44% |
| SD 1.4 | 91.11% | 73.33% | 94.44% |
| SD 1.5 realistic vision | 85.56% | 83.33% | 83.33% |
| SD 3 | 82.22% | 80.00% | 76.67% |
| SD 3.5-L iPhonePhoto | 86.67% | 81.11% | 74.44% |
| SD 3.5-L | 81.11% | 77.78% | 63.33% |

SD 3.5-L under hard JPEG/resize stress remains the lowest slice. It passed the frozen 55% floor
but is the most plausible modern-generator false-negative risk for a private benchmark.

## Promotion and runtime invariants

- Finite results: 7,020/7,020 across baseline/candidate and three deliveries.
- Backend: WebGPU for every result.
- Offline before inference: true for every run.
- E8 AI-to-real decision regressions versus baseline: 0.
- Minimum paired E8-minus-baseline score delta: 0.0 on every delivery.
- E8 warm latency:

| Delivery | Median | p95 | Max |
| --- | ---: | ---: | ---: |
| Clean | 47 ms | 56 ms | 73 ms |
| Web | 33 ms | 44 ms | 56 ms |
| Hard | 28 ms | 35 ms | 76 ms |

Every one of the 19 completeness, recall, promotion, robustness, and latency checks in
`chrome-result.json` passed.

## Combined interpretation

This closes the largest generator-age gap in the prior Tiny-GenImage audit. Combined with the
independent 1,750-image Chrome audit—E8 balanced accuracy 96.86% clean, 91.26% web, and 88.91%
hard while real recall stayed 96.34%, 95.09%, and 92.23%—the candidate now has separate evidence
for modern fake recall and real-image specificity.

It still does not prove organizer-private victory:

- X-AIGD is positive-only and cannot measure false positives;
- the acquired datasets-server cache is revision-checked but is not promised byte-identical to
  the pinned embedded Parquet payload;
- SD 3.5-L hard recall is the weakest observed generator slice;
- no new prize-safe camera-native/editor hard-real public pack passed the legal/source-disjoint
  research gate;
- the frozen 600, Proofmark reserved shard, and final-holdout artifacts were not used.

Accordingly E8 has passed the modern-generator promotion gate, but final production integration
still requires the existing real audit to be accepted as the current specificity evidence plus
full clean-build, ordinary-page, offline, and reproducibility revalidation.
