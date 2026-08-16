# E8 preregistration — baseline-negative rescue branch

Date: 2026-08-16
Baseline: production FORM/65 at commit `a5ac6b717e8e9f0c8d3029a71a8ddd289bac2aaf`
Decision line: fixed `score >= 0.65`
Status at writing: E5-P1 aggregate results are known; **no E8 feature cache, fitted E8 head,
OOF prediction, architecture result, or external result exists**

## Observation that motivates E8

On the preregistered Tiny-GenImage development sample, baseline FORM/65 reached 88.8% clean
balanced accuracy but only 72.6% web and 71.4% hard. Real recall stayed at 96.8–97.2%, while
AI recall fell to 48.0% web and 45.8% hard. ADM, BigGAN, and VQDM were the largest misses.

E5-P1 showed that removing unstable promotions is the wrong direction: it saved real images
but lost more AI images. E8 instead spends a small, explicit real-recall budget to rescue only
baseline-negative cases.

## Frozen feature contract

Use the 1,153 float features already computed in the production graph:

```text
[raw Sieve logit, CLS token 384, patch mean 384, patch std 384]
```

No new backbone, image view, metadata parser, watermark detector, token map, or model download
is introduced. A research graph may expose `form65.features`; it must preserve final FORM/65
scores exactly under an identical batch/execution contract.

Each original row contributes exactly three deterministic examples: official preprocessing
after `clean`, `web`, and `hard` delivery transforms. All views of one row stay in the same fold.

## Frozen learning target

Within each training fold, fit only examples whose baseline final score is below 0.65:

- positive: an AI image currently missed by FORM/65;
- negative: a real image currently correctly rejected by FORM/65.

Baseline-positive examples do not affect the rescue loss because the final candidate is
promotion-only:

```text
candidate_logit = max(baseline_final_logit, shifted_rescue_logit)
```

The shift maps one fitted raw rescue cutoff to the organizer's unchanged 0.65 display line.
Existing positive decisions and scores can only stay the same or increase. The branch cannot
demote an AI image.

Training sample weights give equal total weight to each `(delivery, label)` cell inside the
baseline-negative pool.

## Frozen architectures

Fit exactly two candidates as an ablation, both with standardized inputs:

1. **E8-L:** one L2 logistic layer, `C=1.0`, deterministic LBFGS.
2. **E8-M:** `1153 → 16 ReLU → 1`, Adam, L2 `alpha=0.001`, batch 128, learning rate
   `0.001`, at most 250 epochs, seed 6508, no early-stopping split.

No width, activation, regularization, optimizer, seed, feature subset, or augmentation grid may
be searched on this development role.

Select E8-M only if its OOF worst-delivery balanced accuracy exceeds E8-L by at least 0.5 pp
and it does not trail E8-L by more than 0.2 pp on another delivery. Otherwise select E8-L.

## Grouped OOF protocol

Use five deterministic folds. Within each stratum (`real`, or the exact AI generator), sort
row identities by SHA-256 of `6508:<label>:<generator>:<rowIndex>` and distribute round-robin.
All three views of a row use its fold.

For every fold and architecture:

1. fit scaler and head on baseline-negative training examples only;
2. choose the rescue cutoff on training rows only;
3. evaluate that frozen head and cutoff on the held-out rows.

The cutoff maximizes the minimum clean/web/hard balanced accuracy on training rows subject to:

- real recall on every delivery at least 90%;
- real recall loss from baseline on every delivery at most 3 pp.

Ties choose the higher cutoff, then the higher mean balanced accuracy. `1.0` is included as a
no-promotion cutoff.

## OOF advancement gate

The selected architecture advances only if all conditions hold on concatenated OOF decisions:

1. every score/feature is finite and a repeated fixed batch is bit-identical;
2. balanced accuracy is at least 75% on clean, web, and hard;
3. worst-delivery balanced-accuracy gain is at least 3 pp;
4. real recall is at least 90% on every delivery;
5. real recall loss is at most 3 pp on every delivery;
6. AI recall and every AI-generator recall do not regress (structural promotion-only check);
7. the paired-bootstrap 95% lower bound for BA delta is above zero on web and hard.

Failure rejects E8 for this feature/architecture contract. Do not add capacity or tune the
cutoff rule on the same OOF results.

## Data roles and later gates

- Development/OOF: the already materialized 500 AI + 500 real sample from
  `train-00013-of-00014.parquet`, manifest SHA-256
  `a47d7385ef313278f9a57a7d318a20f72f03af939b164720ff32eb206ebe1aa1`.
- Independent external: all rows of `validation-00001-of-00004.parquet`; untouched until the
  OOF gate passes.
- Reserved direct Proofmark head-to-head: `validation-00003-of-00004.parquet`; untouched until
  the E8 head, external result, browser graph, and score mapping are frozen.
- FORM/65 final 600: sealed and unavailable for E8 selection.

The external shard must reach at least 80% BA on clean, web, and hard, with real recall at least
90% and no per-generator AI regression. Passing Tiny-GenImage is still insufficient for
production: E8 must also pass a source-disjoint modern-generator and hard-real audit, packaged
Chrome parity/latency, clean-profile ordinary-page/offline/dynamic-image UX, fresh clone, and
the one-way final audits.
