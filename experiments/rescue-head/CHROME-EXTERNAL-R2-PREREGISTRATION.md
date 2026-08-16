# E8 Chrome-native external audit R2 preregistration

Date: 2026-08-16
Status: replaces the terminated R1 execution; all model and metric gates are unchanged

## Why R1 was terminated

R1 baseline clean completed 1,750 analyze calls but the harness failed before writing a report
because `real/row-01674-generator-real.jpeg` has intrinsic dimensions `62 x 80`. Production
required both intrinsic dimensions to be at least 96, and the offscreen inference path rejected
the same decoded bitmap as `too small`.

The challenge contains no 96-pixel exemption and requires automatic analysis of images displayed
on ordinary webpages. The old rule also skipped a small source even when CSS displayed it as
large page content. This is a product-eligibility defect, not a model result.

The public Chrome seam was fixed by a red-green integration test:

- a `62 x 80` source displayed as `310 x 400` must receive a finite WebGPU score and one badge;
- the same source displayed as a `31 x 40` icon must remain unscored and receive no badge.

The red run timed out after 10 seconds. The green run passed with a finite score, backend
`webgpu`, one badge for content, and none for the icon.

Exact R2 runtime source hashes:

- `extension/src/content.js`:
  `cc7f2b11fb73f1dcb2869ae8cbdef356767b4a8d9003ac2a06ab8339d8240a76`
- `extension/src/offscreen.js`:
  `a52f96a88670cb6c7c80049e674187e097cd4f28935e1792899ba6197954cf02`
- `test/chrome-image-eligibility.mjs`:
  `8323e4f114c29d797b57889fc20252b7597de5a2620bba8f96f757bd3459089a`

No model, head, threshold, preprocessing transform, materialized byte, metric gate, or dataset
role changed. The frozen candidate's already-observed CPU diagnostic classifies this tiny real
row as AI under web and hard, so including it can only make those candidate real-recall metrics
worse. The eligibility repair is therefore not a favorable-row exclusion or score rescue.

## Frozen R2 inputs and unchanged gates

All hashes, dataset identity, three deliveries, serial execution constraints, and gates in
`CHROME-EXTERNAL-PREREGISTRATION.md` remain controlling, including:

- candidate BA at least 0.80 on clean, web, and hard;
- candidate real recall at least 0.90 on all three;
- no candidate AI-recall regression versus baseline Chrome;
- no paired candidate score below baseline by more than `1e-7`;
- at least +3 pp candidate BA gain on clean and +8 pp on web and hard;
- candidate warm median at most 80 ms and p95 at most 100 ms.

R2 uses all 1,750 rows per delivery, including the tiny real row. CPU parity remains diagnostic
only. The frozen 600 and Proofmark reserved shard remain untouched.
