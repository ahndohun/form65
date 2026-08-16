# E8 independent external result — pass

Date: 2026-08-16
Decision: **pass the locked Tiny-GenImage external gate; continue to browser and distribution-shift audits**

## Lock and data integrity

The head, graph, cutoff, code hashes, and acceptance gates were frozen in
`external-lock.json` before the external shard was downloaded.

- Dataset revision: `6fe130484ab982d389a3b3094be38111757ecba3`.
- External source: `data/validation-00001-of-00004.parquet`.
- Source bytes: 441,983,256.
- Source SHA-256 matched the lock:
  `24d0169086b7398327383a4c2075d551fc663452602f73b3410483529a1d3bbb`.
- All 1,750 rows were used: 875 AI and 875 real.
- Each of seven AI generators contributed exactly 125 images.
- External images had 1,750 unique hashes, no missing files, and zero exact-hash overlap with
  the 1,000 development images.
- Feature extraction returned 5,250/5,250 finite examples and an exact repeated fixed batch.
- External cache SHA-256:
  `a118b76233f74f27171cff21a1110f50e2542d35f2087fa6b551659361d80831`.
- Frozen head SHA-256:
  `0a51f4c634c2fb582b1202ae4c5667f5d154195a00779e84702361b16f34a2be`.
- Head-only ONNX SHA-256:
  `039dfae98ab6d4d79673925c8d7e189d87512abe7829115529867d11ba8bf8af`.

The audit was executed once. No head, weight, cutoff, feature, view, or gate changed after the
result was observed.

## Result

| Delivery | Baseline AI | Baseline real | Baseline BA | E8 AI | E8 real | E8 BA | Delta | Paired 95% delta |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Clean | 84.57% | 97.03% | 90.80% | 97.37% | 96.46% | **96.91%** | **+6.11 pp** | +5.03 to +7.26 pp |
| Web | 52.91% | 96.11% | 74.51% | 87.54% | 94.86% | **91.20%** | **+16.69 pp** | +15.09 to +18.40 pp |
| Hard | 49.60% | 94.29% | 71.94% | 85.71% | 91.54% | **88.63%** | **+16.69 pp** | +15.03 to +18.34 pp |

The frozen head promoted 112/303/316 AI misses and 5/11/24 real images on clean/web/hard.
Real recall remained above the locked 90% floor on every view.

| Generator | Clean | Web | Hard |
| --- | ---: | ---: | ---: |
| ADM | 92.0% | 65.6% | 64.8% |
| BigGAN | 95.2% | 89.6% | 93.6% |
| GLIDE | 100.0% | 92.8% | 86.4% |
| Midjourney | 95.2% | 84.0% | 78.4% |
| SD1.5 | 100.0% | 99.2% | 97.6% |
| VQDM | 100.0% | 86.4% | 84.0% |
| Wukong | 99.2% | 95.2% | 95.2% |

Every aggregate and per-generator AI recall was non-regressive by construction and observation.
All locked external gates passed.

Raw result SHA-256:
`f822104c3a570bae5d8fb8b65cf52be42e0ac47b1856b247fdd46aaa8b36868b`.

## Interpretation boundary

This is strong independent evidence that the 5 KB same-pass rescue branch generalizes to a
different Tiny-GenImage shard. It is not a direct comparison with Proofmark's 94.6% clean and
91.4% web figures because this audit uses a different shard and FORM/65's deterministic
clean/web/hard delivery transforms.

E8 is still not production-approved. Tiny-GenImage contains older generator families and
ImageNet-like real images. The controlling next risks are:

1. real-photo specificity outside this corpus;
2. modern generators absent from Tiny-GenImage;
3. WebGPU/Chrome numerical parity for the added FP32 `Gemm + Max`;
4. actual packaged latency and extension behavior;
5. the untouched direct Proofmark final-shard comparison and FORM/65 final audit.
