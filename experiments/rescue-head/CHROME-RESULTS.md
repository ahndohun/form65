# E8 packaged Chrome/WebGPU result — strict parity gate failed

Date: 2026-08-16
Decision: **do not promote yet; measure accuracy in the actual Chrome backend next**

## Frozen inputs

- candidate SHA-256:
  `36e9799c412b8145c320401f56484154a77157f3177fccf0ffadab632d2357e1`
- fixed threshold: `0.65`
- runtime: installed Google Chrome `151.0.7922.138`, clean temporary profile, unpacked
  self-contained extension, offline before parity inference
- fixtures: the preregistered 26 non-contact-sheet demo assets, used only for runtime parity

The first Python invocation failed before model loading because the system interpreter did not
contain ONNX Runtime. The recorded reference was then produced with the cached offline
`onnxruntime==1.22.1` environment used by this research family. No package, model, gate, or
threshold was changed.

The first Chrome-for-Testing 152 launch never exposed a DevTools endpoint. Inspection showed the
downloaded app had macOS quarantine metadata; clearing that exact app bundle's quarantine did not
make the ad-hoc-signed bundle launch. Both failures occurred before extension or model loading.
They are recorded as a browser-bundle limitation, not as an E8 result. No further attempts were
made. Installed Chrome 151 launched immediately and is the controlling run below.

## Strict result

| Gate | Result |
| --- | ---: |
| Candidate hash frozen | pass |
| Finite WebGPU scores | 26/26, pass |
| Python/Chrome decision parity | **25/26, fail** |
| Chrome BA loss versus Python | +2.78 pp, pass |
| Score delta p95 | 0.04624, pass |
| Score delta maximum | **0.10540, fail** |
| Warm median | 57 ms, pass |
| Warm p95 | 78 ms, pass |
| Offline below-viewport E2E | pass |
| Ordinary HTTP/data/blob/iframe page | pass |

The locked aggregate result is **fail**. The gate was not relaxed after seeing the result.

The single mismatch was labelled AI `ai-05.jpg`:

- Python CPU candidate: `0.584957`, non-AI;
- Chrome WebGPU candidate: `0.690356`, AI;
- absolute delta: `0.105399`.

This mismatch improves the labelled fixture rather than hurting it, but it still violates the
predeclared backend-equivalence gate. Chrome balanced accuracy on the 26 fixtures was 72.92%
versus Python's 70.14%; these reused fixtures are not an accuracy claim.

## Candidate-specific diagnostic

The prior baseline WebGPU soak report contains the same 26 source assets. Against that diagnostic
report, E8 candidate scores were non-decreasing for all 26, exactly unchanged for 20, increased
for six, and changed no decision. The sole Python/Chrome mismatch was one of the exactly
unchanged baseline scores: baseline and candidate WebGPU both produced `0.690356` for
`ai-05.jpg`. This makes the mismatch an inherited CPU-versus-WebGPU divergence rather than an
observed regression from the added `Gemm + Max` branch.

That comparison is diagnostic only because it was not a new paired browser run and does not
override the failed preregistered gate.

## Actual extension behavior

The candidate passed both clean-profile behavior flows:

- Below-viewport page, server stopped and Chrome offline before inference: 4/4 finite WebGPU
  scores, correct confidence badges and blur decisions, reveal and restore succeeded, no page
  diagnostics.
- Ordinary page: initial HTTP image scored, then the server was stopped and Chrome was made
  offline; HTTP-byte priming, new data URL, new blob URL, and iframe image all received finite
  WebGPU scores and badges. Network request count stayed `2 -> 2` after the offline gate. Reveal
  and restore succeeded with no diagnostic.

## Interpretation and next gate

The E8 graph is fast and behaves correctly in the actual extension, but its CPU-derived audit is
not numerically interchangeable with the WebGPU deployment backend. Therefore production
approval remains withheld.

The next experiment must not tune E8. It must score the already-frozen independent external
dataset directly through packaged Chrome WebGPU across clean, web, and hard deliveries. The
controlling questions are actual browser balanced accuracy and real recall, not whether CPU and
GPU produce identical floating-point values. If any delivery falls below 80% BA or 90% real
recall, E8 is rejected. The frozen 600 and Proofmark reserved shard remain untouched.

Raw, recomputable artifacts:

- `chrome-gate-result.json`
- `chrome-webgpu-parity.json`
- `chrome-python-reference.json`
- `chrome-candidate-e2e.json`
- `chrome-candidate-ordinary.json`
- `summarize-chrome.py`
