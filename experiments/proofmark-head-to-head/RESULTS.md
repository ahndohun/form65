# E8 vs Proofmark v3: direct locked head-to-head

Date: 2026-08-16
Status: **FAIL — E8 is not the all-slice winner**

## Outcome

The public Proofmark result is reproducible, not a bluff benchmark. Its own Q8 benchmark runner
reproduced the checked-in clean and web-stress metrics exactly on all 1,749 locked rows.

FORM/65 E8 was then scored on the identical original and web bytes through a fresh packaged
Chrome 151 profile, with Chrome offline before inference and WebGPU as the only backend.

| Locked view | Proofmark BA | FORM/65 E8 BA | E8 delta | Paired 95% bootstrap interval |
|---|---:|---:|---:|---:|
| clean | 94.569% | **96.913%** | **+2.344%p** | +1.257 to +3.487%p |
| web stress | **91.425%** | 89.423% | **-2.002%p** | -3.660 to -0.401%p |

E8 clean details: AI recall 97.826%, real recall 96.000%, worst generator 91.200%, warm
median 28 ms and p95 60 ms.

E8 web details: AI recall 90.046%, real recall 88.800%, worst generator (ADM) 62.400%, warm
median 26 ms and p95 51 ms.

All 3,498 E8 scores were finite, error-free, offline, and produced by WebGPU. Row identity,
source hashes, source dimensions/formats, label counts, and deterministic web transforms were
audited. The source Parquet SHA-256 was
`e8efe734ebe1757d4995a763688ca91c5a2752edfea7f381708220d4c28b7ae2`.

## Gate decision

Five of eight preregistered gates passed. E8 failed the three gates that matter for claiming an
all-slice win:

- it did not exceed Proofmark BA on web stress;
- web real recall was below the preregistered 90% floor;
- web worst-generator recall was below the preregistered 70% floor.

The clean advantage and web disadvantage are both statistically separated from zero in the
preregistered paired bootstrap. E8 therefore cannot be described as better than Proofmark on
every measured dimension.

## Integrity boundary

This Proofmark shard is now exposed. It may be used to explain this completed comparison, but it
must not be used to tune, select, or promote a successor. Any web-robust successor must be fixed
on a source-disjoint development corpus and evaluated once on a different unopened external
source.

The result still does not estimate the organizer's private benchmark directly. E8 is 14.423%p
above the official 75% cut on this web suite, but the preregistered question was stronger: beat
the strongest public competitor on both identical views. It failed that stronger question.

## Reproduction

```bash
node experiments/proofmark-head-to-head/summarize.mjs
```

Machine-readable evidence is in `result.json`; raw system outputs are
`proofmark-{clean,web}.json` and `form65-{clean,web}.json`.
