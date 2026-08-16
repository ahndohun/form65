# E8 grouped-OOF result — advances to external audit

Date: 2026-08-16
Decision: **OOF pass; linear rescue selected; external role remains unobserved at this point**

## Integrity and reproducibility

- Development source: 500 AI + 500 real rows from the preregistered Tiny-GenImage train shard.
- Feature cache: 3,000 examples = 1,000 row identities × clean/web/hard, shape
  `[3000, 1153]`, all finite.
- Cache SHA-256: `6c87360f30b585c864f335bbb24c2c6d36809d99b36c0e922610194a7a0ee671`.
- Fixed-batch feature/logit repeat: bit-identical.
- Five row-grouped fold sizes: 203, 200, 200, 200, 197 unique rows.
- Every original row's three delivery views use one fold.
- Repeating the entire fit produced byte-identical OOF JSON and head JSON.
- OOF result SHA-256: `89af2456d19e54b562a21fe6b1b29be85f6149edfff3c14c0b6e5bfffba96ab4`.
- Selected head SHA-256: `0a51f4c634c2fb582b1202ae4c5667f5d154195a00779e84702361b16f34a2be`.

## OOF result

The preregistered rule selected the linear head. The 16-unit MLP failed to exceed the linear
worst-view BA by 0.5 pp and was worse on hard, so the extra capacity was rejected.

| Delivery | Baseline AI | Baseline real | Baseline BA | E8-L AI | E8-L real | E8-L BA | Delta | Paired 95% delta |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Clean | 80.8% | 96.8% | 88.8% | 96.6% | 96.4% | **96.5%** | **+7.7 pp** | +6.1 to +9.4 pp |
| Web | 48.0% | 97.2% | 72.6% | 84.6% | 95.4% | **90.0%** | **+17.4 pp** | +15.2 to +19.7 pp |
| Hard | 45.8% | 97.0% | 71.4% | 82.6% | 94.8% | **88.7%** | **+17.3 pp** | +15.2 to +19.6 pp |

Every AI generator improved or stayed unchanged on all three views. Hard generator recalls
became ADM 57.6%, BigGAN 94.2%, GLIDE 91.5%, Midjourney 77.0%, SD1.5 90.1%, VQDM 77.0%,
and Wukong 89.3%.

All preregistered OOF gates passed: every view above 75%, worst-view gain above 3 pp, real
recall above 90%, real-recall loss within 3 pp, no aggregate or per-generator AI regression,
and positive web/hard paired-bootstrap lower bounds.

## Capacity and runtime contract

- Selected architecture: standardized `1153 → 1` logistic layer.
- New trainable parameters: 1,154.
- The scaler is folded into the weight and bias.
- Candidate graph growth: 5,053 bytes, from 43,786,037 to 43,791,090 bytes.
- No second model, second image view, extra backbone pass, metadata rule, or threshold change.
- Final candidate remains `max(existing FORM/65 logit, E8 rescue logit)` at the exact 0.65 line.

The embedded full graph and the same FP32 `Gemm + Max` head-only audit graph matched at logit
precision on 81 fixed smoke rows: maximum delta 0, decision parity 100%. A NumPy dot product
differed by at most `1.2397766e-5` because of accumulation order, so external decisions use the
head-only ONNX rather than NumPy.

Candidate graph SHA-256:
`36e9799c412b8145c320401f56484154a77157f3177fccf0ffadab632d2357e1`.

Head-only audit graph SHA-256:
`039dfae98ab6d4d79673925c8d7e189d87512abe7829115529867d11ba8bf8af`.

## Negative control

Labels were permuted once at original-row granularity, preserving 500/500 balance and keeping
all three views together. Baseline logits were then fixed negative so a valid no-promotion
cutoff always existed. The unchanged pipeline produced:

- linear worst-view BA 48.9%;
- MLP worst-view BA 49.2%;
- external-advancement gate: fail.

This does not mathematically prove absence of every dataset dependency, but it falsifies the
simple label/fold leakage explanation for the observed OOF gain.

## Remaining falsifiers

E8 is not a production winner yet. It must now pass, in order:

1. the locked independent Tiny-GenImage validation shard once;
2. source-disjoint modern-generator and hard-real audits;
3. packaged Chrome score/decision parity and latency;
4. the clean-profile ordinary-page/offline/dynamic/blur/reveal suite;
5. an untouched Proofmark final-shard head-to-head;
6. the one-way FORM/65 final audit only after all choices are frozen.

Raw results: `dev-oof-result.json`, `dev-head.json`, `parity-result.json`, and
`dev-feature-metadata.json`.
