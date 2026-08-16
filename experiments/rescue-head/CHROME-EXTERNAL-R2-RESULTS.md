# E8 Chrome-native held-out validation R2 — pass

Date: 2026-08-16
Decision: **deployment-backend gate passed; continue to modern-generator and hard-real audit**

## Integrity

- model, E8 head, threshold, external shard, delivery transforms, and metric gates remained
  frozen;
- all 1,750 held-out rows were used under clean, web, and JPEG-40 deliveries;
- baseline and candidate each completed 5,250 rows in isolated clean Chrome profiles;
- all 10,500 results were finite and backend `webgpu`;
- Chrome was offline before every scoring run;
- current materialized-byte identity:
  `4e056f5ef3dfa3e78f149f8161f305ef227dc05317caeb708a14cb128322bc6c`;
- the frozen 600 and Proofmark reserved shard were not opened.

R1's universal small-image eligibility defect was repaired through the separately recorded
red-green DOM test. R2 includes the previously failing `62 x 80` real row; it is not excluded.

## Actual packaged Chrome result

| Delivery | Baseline AI | Baseline real | Baseline BA | E8 AI | E8 real | E8 BA | E8 gain |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Clean | 85.03% | 97.03% | 91.03% | **97.37%** | 96.34% | **96.86%** | **+5.83 pp** |
| Web | 52.23% | 96.23% | 74.23% | **87.43%** | 95.09% | **91.26%** | **+17.03 pp** |
| JPEG-40 | 48.57% | 94.86% | 71.71% | **85.60%** | 92.23% | **88.91%** | **+17.20 pp** |

Every locked absolute and relative metric gate passed:

- E8 BA stayed above 80% on every delivery;
- E8 real recall stayed above 90% on every delivery;
- E8 AI recall improved on every delivery;
- BA gain exceeded the +3 pp clean and +8 pp web/hard floors.

Across every paired browser row the candidate score was never below the baseline score, matching
the intended promotion-only `Max` invariant. Scores increased on 837 clean, 776 web, and 777 hard
rows; the remaining rows were unchanged within `1e-7`.

CPU/Chrome decision parity was diagnostic only and measured 99.83% clean, 99.49% web, and 99.14%
hard for E8. The Chrome metrics above, not CPU parity, control this deployment audit.

## Speed

| Delivery | Warm median | Warm p95 | Locked maximum |
| --- | ---: | ---: | ---: |
| Clean | 28 ms | 62 ms | 80 / 100 ms |
| Web | 27 ms | 42 ms | 80 / 100 ms |
| JPEG-40 | 27 ms | 34 ms | 80 / 100 ms |

Each timing excludes the first model-loading image. All runs were serial and stayed below roughly
307 MB maximum parent-process RSS in the command reports. A final fresh-profile two-row smoke
preserved both decisions with finite WebGPU scores.

## Interpretation boundary

This is the strongest evidence so far because it measures the exact packaged deployment backend,
not a Python proxy. It confirms that E8's large CPU external gains survive Chrome WebGPU and that
the added 5 KB head remains fast and promotion-only.

It still does not establish full private-evaluator victory. This validation shard is drawn from
the same Tiny-GenImage corpus as development; the measured boundary is zero exact-hash overlap,
not source-family independence. Tiny-GenImage contains older generator families and ImageNet-like
real images. Modern-generator coverage and difficult real-photo/editor false positives therefore
remain separate audit questions.

Machine-readable result: `chrome-external-r2-result.json`.
