# Benchmark

All decisions use the production line `score >= 0.65`. The organizer's private evaluation is the
official qualification result.

## Current E8: held-out Chrome validation

E8 was frozen after grouped development selection and evaluated once on all 1,750 rows of a
separate pinned Tiny-GenImage validation shard. It is a different shard from development within
the same corpus, with zero exact-hash overlap. E8 ran clean, web, and JPEG-40 deliveries through
isolated packaged Chrome profiles after Chrome was switched offline. Every one of the 5,250 E8
scores was finite and used WebGPU.

| Delivery | AI recall | Real recall | Balanced accuracy |
| --- | ---: | ---: | ---: |
| Clean | 97.37% | 96.34% | **96.86%** |
| Web | 87.43% | 95.09% | **91.26%** |
| JPEG-40 | 85.60% | 92.23% | **88.91%** |

Warm E8 median/p95 latency was 28/62 ms clean, 27/42 ms web, and 27/34 ms JPEG-40. Protocol and
machine-readable rows are in
[`experiments/rescue-head/CHROME-EXTERNAL-R2-RESULTS.md`](experiments/rescue-head/CHROME-EXTERNAL-R2-RESULTS.md).

## V1 historical frozen final holdout

The candidate, preprocessing, threshold, sources, seed, duplicate policy, and pass criteria were written to [bench/final-holdout-protocol.md](bench/final-holdout-protocol.md) before any final score was observed.

- AI: 300 deterministic GPT-4o samples from `Yejy53/GPT-ImgEval` at revision `d70b2e4bac66d62d830b7083f9e12cad423f658a`.
- Real: 300 deterministic photographs from the official Open Images validation set.
- Audit: 600/600 retained after exact and perceptual comparison with 5,943 development images; zero exclusions.
- Views: identical image identities scored as clean, web-delivered, and hard-delivered variants.

| View | Model | AI recall | Real recall | Balanced accuracy | Delta vs base | Paired 95% delta |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Clean | Calibrated Sieve | 84.33% | 96.33% | 90.33% | — | — |
| Clean | FORM/65 V1 | **95.33%** | 91.67% | **93.50%** | **+3.17 pp** | +1.00 to +5.33 pp |
| Web | Calibrated Sieve | 59.33% | 96.67% | 78.00% | — | — |
| Web | FORM/65 V1 | **73.00%** | 92.33% | **82.67%** | **+4.67 pp** | +2.50 to +6.83 pp |
| Hard | Calibrated Sieve | 50.67% | 93.00% | 71.83% | — | — |
| Hard | FORM/65 V1 | **68.00%** | 88.33% | **78.17%** | **+6.33 pp** | +4.00 to +8.83 pp |

Every preregistered V1 quality gate passed. This historical holdout was already exposed before
E8 and was not reused to select or report a new E8 score.

Machine-readable evidence:

- [artifacts/final-holdout-audit.json](artifacts/final-holdout-audit.json)
- [artifacts/final-holdout-manifest.jsonl](artifacts/final-holdout-manifest.jsonl)
- [artifacts/final-holdout-clean.json](artifacts/final-holdout-clean.json)
- [artifacts/final-holdout-web.json](artifacts/final-holdout-web.json)
- [artifacts/final-holdout-hard.json](artifacts/final-holdout-hard.json)

## V1 historical Chrome WebGPU

The production extension scored the 600 clean holdout files in Chrome after the image server was closed and the browser was switched offline.

| Check | Result |
| --- | ---: |
| Execution provider | WebGPU only |
| Decision parity | 597/600, **99.5%** |
| Chrome balanced accuracy | **93.33%** |
| Python balanced accuracy | 93.50% |
| Difference | -0.17 pp |
| Median score difference | 0.000572 |
| p95 score difference | 0.033768 |
| Warm mean latency | **67.9 ms/image** |
| Median / p95 / p99 latency | 69 / 87 / 95 ms |
| First-compilation maximum | 514 ms |

Environment: Apple M5 Max, 128 GB RAM, macOS 27.0, Chrome 151.0.7922.138. Latency is end-to-end per image in the extension harness and is hardware-dependent.

Two parity mismatches were real images close to the 0.65 line. The third was an RGBA PNG with meaningful RGB values hidden under fully transparent pixels: Pillow reads those hidden values when converting to RGB, while browser Canvas analyzes the visible premultiplied image. FORM/65 keeps native browser semantics instead of adding a format-specific decoder.

Evidence: [artifacts/chrome-parity-final.json](artifacts/chrome-parity-final.json), [artifacts/chrome-e2e.json](artifacts/chrome-e2e.json), and [artifacts/chrome-e2e.png](artifacts/chrome-e2e.png).

### Hard delivery in Chrome

The identical 600-image Hard view was also staged inside the extension, Chrome was switched offline, and every file was scored through production runtime messages.

| Check | Result |
| --- | ---: |
| Execution provider | WebGPU only |
| Decision parity | 594/600, **99.0%** |
| AI recall | **67.33%** |
| Real recall | **89.00%** |
| Chrome balanced accuracy | **78.17%** |
| Python balanced accuracy | 78.17% |
| Difference | **0.00 pp** |

The DOM path was separately exercised on Hard JPEGs after the page server closed and Chrome went offline; scoring, threshold blur, and click-to-reveal/restore all passed. Evidence: [artifacts/chrome-parity-hard.json](artifacts/chrome-parity-hard.json), [artifacts/chrome-e2e-hard.json](artifacts/chrome-e2e-hard.json), and [artifacts/chrome-e2e-hard.png](artifacts/chrome-e2e-hard.png).

## Reproduction

```sh
npm run check
npm test
npm run build
npm run test:chrome
FORM65_REFERENCE=artifacts/final-holdout-clean.json \
FORM65_QA_MANIFEST=artifacts/final-holdout-manifest.jsonl \
FORM65_QA_EVAL_ROOT=/path/to/eval-root \
FORM65_PARITY_OUTPUT=artifacts/chrome-parity-final.json \
npm run test:parity
```

The holdout images are not redistributed. Their identities and SHA-256 hashes are recorded in the manifest.
