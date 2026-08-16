# FORM/65 modern-generator paired audit preregistration

Date: 2026-08-16
Status: frozen before image payload download or model scoring

## Question

Does the already-frozen E8 promotion candidate retain high AI recall on thirteen modern
X-AIGD generator families when semantic content is matched by UID, after deterministic web
delivery stress, through the packaged Chrome WebGPU path?

This is a **positive-only, one-way audit**. It cannot establish balanced accuracy or real-image
specificity. Existing independent real gates remain controlling, and a new lawful hard-real
source is still required before a final private-evaluator claim.

## Frozen models and runtime

- threshold: exactly `0.65`; no recalibration
- production baseline model:
  `models/form65-promotion.fp16.onnx`, SHA-256
  `460cde260bdb5a476a2b972bbf1471bf9563866da7caabf3b2cfa72950e65aab`
- E8 candidate model: `/private/tmp/form65-e8-candidate-v2.onnx`, SHA-256
  `36e9799c412b8145c320401f56484154a77157f3177fccf0ffadab632d2357e1`
- E8 head-only diagnostic model: SHA-256
  `039dfae98ab6d4d79673925c8d7e189d87512abe7829115529867d11ba8bf8af`
- `extension/src/content.js`: SHA-256
  `cc7f2b11fb73f1dcb2869ae8cbdef356767b4a8d9003ac2a06ab8339d8240a76`
- `extension/src/offscreen.js`: SHA-256
  `a52f96a88670cb6c7c80049e674187e097cd4f28935e1792899ba6197954cf02`
- Chrome runs are serial. No simultaneous WebGPU/model process is allowed.

No model, threshold, view rule, generator gate, or sample may change after the first selected
image payload is opened.

## Dataset role and immutable identity

- dataset: `Coxy7/X-AIGD`
- dataset revision:
  `92180f32030507ab54a40d6f1b88f39d6cec8178`
- config/split: `default/labeled_test`
- role: modern-generator positive-only external diagnostic, opened once
- source family: all X-AIGD and Quality-Paradox data are one family and become permanently
  unavailable as a future independent audit after this run
- license boundary: public fake card is CC BY 4.0; images are used only as detector evaluation
  inputs and are not redistributed or included in the extension

Metadata acquisition uses the official datasets-server `/rows` endpoint in pages of at most
100. Every page must satisfy all of the following before a manifest is accepted:

- HTTP `X-Revision` equals the target revision;
- every cached asset path contains the same revision;
- `partial` is false;
- required cells are not truncated;
- row indices are exactly contiguous with no duplicate;
- the Hub revision-aware API returns the same SHA.

Signed URL query strings are temporary and are not retained in the durable manifest.

Frozen model-blind metadata result:

- rows: 2,419; unique UIDs: 1,290; complete thirteen-generator UIDs: 51
- internal metadata identity:
  `e5ba49d6f5802b310514d5ef6fc33df7b67b4686fcb3e0f222308c2b78b993ab`
- `xaigd-labeled-test-metadata.json` SHA-256:
  `25d9aa5c1315a1ad7c8e9d0bfe19f89b151262852912260c6ee2ba5b4d33f798`

## Model-blind paired selection

Only `revision`, `row index`, `generator`, `uid`, dimensions, format, and asset path may be read
before selection. Prompts, artifact polygons, image pixels, quality annotations, existing
detector scores, and model outputs are forbidden.

1. Find the exact set of thirteen observed generators.
2. Keep only UIDs with exactly one row from every generator.
3. Compute `SHA256(revision || "\0uid\0" || uid)` for each complete UID group.
4. Sort by that digest, then UID as a deterministic tie-break; select the first 50 complete
   groups and include all thirteen rows: 650 paired images.
5. Excluding those 50 UIDs, rank each generator's remaining rows by
   `SHA256(revision || "\0extra\0" || generator || "\0" || uid)`.
6. Visit generators in the fixed order
   `SHA256(revision || "\0generator-order\0" || generator)` for 40 rounds. In each round,
   take the first row whose UID has not been assigned anywhere else.
7. The controlling sample is 90 rows per generator, 1,170 images, and 570 UID clusters:
   50 clusters of size thirteen plus 520 globally unique extra clusters.

The paired core deliberately repeats semantic identity across generators, while the extension
rows add generator-specific content coverage. UID is the cluster/bootstrap unit; 1,170 rows
must never be treated as 1,170 independent prompts.

Frozen model-blind selection result:

- internal selection identity:
  `840a82d334857a4785c1f89aa25ac613a0f197d15c42ad60699b6abcc510e4fa`
- `xaigd-selection.json` SHA-256:
  `eb3dc769d5c02dbf054dd7b5a23c3096cb196ff72ad798b71f100a6973d5f2ca`
- UID multiplicity: 50 clusters × 13 rows and 520 clusters × 1 row

## Fixed delivery views

- `clean`: acquired cached asset bytes, decoded once without enhancement
- `web`: RGB, longest side at most 768 pixels using bilinear resize, JPEG quality 60
- `hard`: RGB, longest side at most 512 pixels using bilinear resize, JPEG quality 40

The exact Pillow version, source/content SHA-256, transformed byte SHA-256, pixel dimensions,
and transform code SHA-256 are recorded before inference. Failed acquisition is retried only
for the same row; it is never replaced by another UID.

## Primary Chrome gates

The baseline and E8 extension score the exact same manifest, one run at a time. Chrome is put
offline before the first inference, and every row must report backend `webgpu` with a finite
score and no error.

At fixed threshold `0.65`, E8 must satisfy every gate:

1. **Generator-macro AI recall:** clean at least 90%, web at least 80%, hard at least 75%.
2. **Worst-generator AI recall:** clean at least 75%, web at least 60%, hard at least 55%.
3. **Promotion invariant:** no E8 decision may regress from AI to real relative to baseline;
   no paired E8 score may be below baseline by more than `1e-6`.
4. **Robustness:** generator-macro clean-to-hard recall loss at most 20 percentage points.
5. **Latency:** E8 warm median at most 80 ms/image and p95 at most 100 ms/image for every view.
6. **Completeness:** 1,170/1,170 rows per view, thirteen generators, 570 UID clusters, all
   finite WebGPU results, and offline-before-inference true.

Report aggregate recall, generator-macro recall, each generator recall, Wilson intervals, and
a UID-cluster paired bootstrap interval for E8-minus-baseline. The latter are diagnostics;
the fixed gates above decide pass/fail.

## Failure policy

- Passing this audit is necessary but not sufficient for production promotion.
- A failure rejects E8 for the current submission. It must not be tuned and re-certified on
  this same X-AIGD family.
- A pass does not justify a balanced-accuracy, camera-native, or private-evaluator claim.
- The frozen 600, Proofmark reserved shard, and all final-holdout artifacts remain unopened and
  are excluded from this experiment.

## Model-blind amendment after metadata enumeration

The initial preregistration proposed 100 complete UID groups. The compact metadata enumeration
then showed 2,419 rows, 1,290 unique UIDs, and only **51** complete thirteen-generator groups.
No image payload, prompt, artifact label, model score, or model output had been read. Before any
image download or inference, the controlling selection was amended to the 50-paired-plus-40-extra
design above. This preserves a nearly exhaustive paired core while increasing each generator from
50 to 90 observations without substituting favorable images or looking at detector behavior.
