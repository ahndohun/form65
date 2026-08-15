# Frozen final holdout protocol

This file was written before any final-holdout score was observed. The final
holdout is a one-way go/no-go test, not another model-selection set.

## Frozen candidate

- Base model: `models/sieve-ft1.fp16.onnx`
  - SHA-256: `87277637277f7d4f82222f0aaf1b4b114132ca13e5e4f02f71a65693e9606aed`
- Promotion head: `/private/tmp/form65-robust-promotion-head.json`
  - SHA-256: `d35d0284c2bfd39b2462610407e1785822f91b3658436d88a7c71f484e39acf8`
- Evaluation ONNX: `/private/tmp/form65-robust-promotion-eval.fp16.onnx`
  - SHA-256: `141bef3e6a3a917ba165f48e60af72b2b288997a41fd6fb387f6d2e2531f69d0`
- Decision rule: fixed score threshold `0.65`.
- Preprocessing: short side `440`, bicubic resize, center crop `384`, ImageNet
  normalization.
- Candidate rule: preserve every calibrated-Sieve positive; promote a negative
  only when the frozen token-distribution head crosses its frozen gate.

No weight, bias, threshold, preprocessing, or routing change is allowed after
opening final-holdout results. A failure rejects this candidate.

## Untouched data

- AI: 300 deterministic samples from `Yejy53/GPT-ImgEval` at revision
  `d70b2e4bac66d62d830b7083f9e12cad423f658a` (GPT-4o images).
- Real: 300 deterministic samples from the official Open Images validation
  manifest and public validation-image bucket.
- Sampling seed: `1337`, using the deterministic source downloaders in the
  audited Veridict evaluation code.
- Remove unreadable files and exact/perceptual duplicates of development data
  before inference. Record the resulting identities and content hashes.
- Score the identical retained images at clean, web, and hard delivery views.

These sources were not used to fit the promotion head or select its gate.

## Pass criteria

The frozen candidate passes only if all conditions hold:

1. Balanced accuracy is at least `75%` on clean, web, and hard views.
2. It does not reduce calibrated-Sieve balanced accuracy on any of those views.
3. AI recall does not reduce on any view (guaranteed by design, verified in the
   delivered graph).
4. Actual Chrome WebGPU decision parity with the Python reference is at least
   `98%`, and Chrome balanced accuracy is no more than `0.5` percentage points
   below the reference.
5. Offline extension scoring, the `0.65` blur decision, bounded queue/cache,
   model hash verification, and package checks all pass.

Passing this protocol supports a submission-readiness claim. It does not by
itself prove organizer acceptance, first place, or payment.
