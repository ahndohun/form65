# FORM/65 compliance checklist

This checklist maps the POIDH bounty text to evidence in the public source tree. A checked
box means the cited behavior was verified; it does not predict the organizer's private score.

## Line-by-line traceability

Every non-empty line in the supplied 91-line bounty text appears below in source order.
Headings and organizer explanations are retained so that the audit does not cherry-pick only
the numeric requirements.

Legend: **PASS** = locally verified, **VERIFY** = test still required, **EXTERNAL** = only the
organizer or claim transaction can close it, **CONTEXT** = explanatory text rather than a
submission obligation.

| Line | Bounty text | FORM/65 evidence or required proof | Status |
| ---: | --- | --- | --- |
| 1 | `the challenge` | Section heading; lines 2–10 are audited separately. | CONTEXT |
| 2 | Build a Google Chrome extension that reliably detects AI-generated images using only the compute available inside the browser. | Native extension source, bundled ONNX graph, WebGPU-only runtime, 88.91% independent external hard-view Chrome BA; organizer reliability remains line 26's external gate. | PASS |
| 4 | No cloud inference. | `offscreen.js` loads only `chrome.runtime.getURL("model/model.onnx")`; no inference endpoint exists. | PASS |
| 5 | No external APIs. | Production source has no fixed external endpoint or API client; it only reads the displayed image URL. | PASS |
| 6 | No local server dependencies. | Production source has no localhost reference or native bridge. Test servers are harness-only and are closed before inference. | PASS |
| 7 | Everything must run entirely inside the browser runtime. | Content script, MV3 service worker, offscreen document, ONNX Runtime Web, and WebGPU are all packaged in `dist/`. | PASS |
| 8 | Install the extension, visit any webpage, and AI-generated images should automatically be identified with a confidence score. | `<all_urls>` all-frame content script plus clean-profile HTTP/data/blob test: top-level, framed, initial, and dynamically inserted `<img>` elements receive `AI N%` badges automatically. | PASS |
| 10 | The goal is to create a detector that is genuinely useful for everyday browsing while preserving user privacy by never sending image data to a remote server. | Ordinary-page test covers automatic badge, blur, and reveal; static policy test rejects upload transports/methods, telemetry, localhost, and inference endpoints. | PASS |
| 12 | `requirements` | Section heading; lines 13–23 are audited separately. | CONTEXT |
| 13 | `Your submission must:` | Introduces mandatory lines 15–22. | CONTEXT |
| 15 | Be fully open source under the MIT License. | Root and built `LICENSE`; notices for Sieve, Community Forensics, preprocessing, and ONNX Runtime. | PASS |
| 16 | Run as a native Manifest V3 Google Chrome extension. | `manifest_version: 3`, module service worker, content script, offscreen document. | PASS |
| 17 | Perform all inference locally using browser technologies such as WebGPU, WebAssembly, or WebGL. | `InferenceSession.create(... executionProviders: ["webgpu"])`; no cloud or WASM EP fallback. | PASS |
| 18 | The extension may perform a one-time download of publicly available model weights during initial setup. After that, all inference must run entirely offline and the extension may not download additional models, weights, or inference-related assets. | Build fetch is pinned and hash-checked; finished `dist/` bundles the graph and ORT runtime, so extension runtime downloads none. | PASS |
| 19 | Automatically analyze images displayed on ordinary webpages. | `test:ordinary` proves top-level and framed HTTP/data/blob `<img>` elements through the mutation/intersection path. CSS backgrounds and closed shadow roots are outside the documented scope. | PASS |
| 20 | Display a confidence score for every analyzed image. | Successful results always create an `AI N%` badge, including scores below 65%. | PASS |
| 21 | Include complete build and installation instructions. | README tool versions, clean build commands, expected graph hash, and Load Unpacked path were executed from a fresh public clone. | PASS |
| 22 | Be fully reproducible from source. | The documented two-stage build rebuilt E8 byte-for-byte at SHA-256 `36e979…7e1`; a fresh-clone rerun is required after the E8 commit is pushed. | VERIFY |
| 23 | Any browser-local detection approach is permitted, including learned models, metadata analysis, watermark detection, hybrid pipelines, or other techniques. | FORM/65 uses one learned graph; no additional obligation. | CONTEXT |
| 25 | `the bar` | Section heading; lines 26–34 are audited separately. | CONTEXT |
| 26 | To win this bounty, your extension must achieve at least 75.0% balanced accuracy on our evaluation benchmark while using a 65% confidence threshold. | Fixed 0.65 is verified; only organizer-private evaluation can verify its score. | EXTERNAL |
| 28 | Balanced accuracy gives equal weight to correctly identifying both real and AI-generated images. | Scoring code computes the mean of AI recall and real recall; artifact tables report both classes. | PASS |
| 30 | The benchmark consists of a held-out set of real and AI-generated images assembled from publicly available datasets and additional web-realistic samples. | Organizer dataset is external; E8 proxy evidence includes independent clean/web/hard Chrome views, a 13-generator modern positive slice, and an exact-byte Proofmark comparison. | CONTEXT |
| 32 | The exact evaluation images will remain private until the bounty concludes to discourage benchmark overfitting. The evaluation methodology and scoring process will remain consistent for every submission. | No access is claimed; public docs explicitly call organizer images private and decisive. | CONTEXT |
| 34 | We evaluated an existing open-source browser-based detector—which itself relies on a local backend server rather than pure in-browser inference—and it failed to achieve 60% balanced accuracy on our benchmark. This suggests there is significant room for improvement under these constraints. | Organizer background statement; no submission obligation. | CONTEXT |
| 36 | `evaluation` | Section heading; lines 37–45 are audited separately. | CONTEXT |
| 37 | `When you believe your extension is ready:` | Introduces the evaluation workflow. | CONTEXT |
| 39 | Submit a claim linking to your public GitHub repository. | Public repo exists at `github.com/ahndohun/form65`; on-chain claim is not yet confirmed. | EXTERNAL |
| 40 | The maintainers will independently build your extension from source. | The previous public revision passed a fresh-clone audit; the current E8 revision must repeat that audit after push. Maintainer execution remains independent. | VERIFY |
| 41 | The extension will be evaluated using a clean Chrome installation and a fresh browser profile. | Fresh-clone E2E created a new temporary Chrome profile and loaded only the freshly built `dist/`. | PASS |
| 42 | Internet access will be disabled after the initial model download and native localhost APIs will be blocked. | The packaged build needs no model network or localhost. Clean Chrome additionally scores embedded data/blob images offline and, when a stable far HTTP response of at most 8 MiB finishes priming before shutdown, scores the retained response with no post-shutdown request. Immediate shutdown, changing/authenticated URLs, eviction, and unavailable WebGPU remain documented limits. | PASS |
| 43 | The extension will be tested against the maintainer benchmark using the required 65% confidence threshold. | Production line is fixed at 0.65; private score remains external. | EXTERNAL |
| 44 | You will receive the evaluation results. | Future organizer action. | EXTERNAL |
| 45 | If your submission reaches the qualifying score and complies with every rule below, you win the bounty. | Cannot be claimed before organizer verification. | EXTERNAL |
| 47 | `rules` | Section heading; lines 48–58 are audited separately. | CONTEXT |
| 48 | `Your submission may not:` | Introduces prohibitions in lines 50–55. | CONTEXT |
| 50 | Use cloud inference. | Same verified evidence as line 4. | PASS |
| 51 | Send image data to external services. | Production performs no upload, POST, beacon, telemetry, or analysis API request. | PASS |
| 52 | Depend on local Python, Node.js, Flask, or similar backend processes. | Python/Node are build and test tools only; `dist/` runs in Chrome alone. | PASS |
| 53 | Download additional models after initial setup. | Runtime model URL is extension-local; no additional model URL exists. | PASS |
| 54 | Hardcode benchmark image hashes or lookup tables. | Production contains no benchmark IDs, hashes, decisions, or lookup branch; graph is a general learned model. | PASS |
| 55 | Circumvent the evaluation process. | Same source and fixed threshold are used for proxy QA and evaluator build; no environment or dataset-specific bypass. | PASS |
| 56 | The maintainers reserve the right to disqualify any submission that technically satisfies the letter of these rules while clearly violating their spirit. | Minimal real inference, explicit limitations, and proxy labeling address the spirit; final judgment is discretionary. | EXTERNAL |
| 58 | The objective of this bounty is to create a practical, easy-to-use, privacy-preserving AI image detector that performs real inference entirely inside a Chrome extension. | Ordinary-page Chrome QA proves automatic badges, reversible blur, fixed presentation, bounded byte retention, and no settings dependency. | PASS |
| 60 | `winner-take-all` | Section heading; lines 61–70 are audited separately. | CONTEXT |
| 61 | The first submission that legitimately achieves 75.0% balanced accuracy wins the entire prize pool. | Timing and legitimacy are organizer/on-chain facts; no victory is claimed. | EXTERNAL |
| 63 | `A qualifying submission must:` | Introduces lines 65–69. | CONTEXT |
| 65 | Meet or exceed the required score. | Only organizer-private benchmark can close. | EXTERNAL |
| 66 | Build successfully from source. | Fresh public clone completed model fetch, exact graph rebuild, extension build, static tests, and clean-profile Chrome E2E. | PASS |
| 67 | Be fully reproducible. | Rebuilt graph matched the documented SHA-256 exactly and the packaged graph matched it again. | PASS |
| 68 | Comply with every rule above. | Every locally testable rule is closed; organizer score and accepted claim remain explicit external gates. | EXTERNAL |
| 69 | Be licensed under the MIT License. | Same verified evidence as lines 15 and 79. | PASS |
| 70 | If multiple qualifying submissions are received before verification is complete, priority will be given to the earliest valid submission. | Requires accepted on-chain claim timestamp; not a code property. | EXTERNAL |
| 72 | `Special Note` | Section heading for organizer discretion. | CONTEXT |
| 74 | If, after significant community participation, it becomes clear that the qualifying threshold is unrealistically high, the bounty creator and contributors may collectively amend the required score before any winner is declared. In this case, we would likely choose to reward the best performing extension that meets the spirit of the bounty. | Organizer contingency; FORM/65 should preserve practical/spirit compliance regardless. | CONTEXT |
| 76 | However, we also reserve the right to cancel this bounty (and refund all contributors) should the benchmark not be met and it is clear that there will not be an extension that comes close to meeting the rest of the bounty requirements. | Organizer contingency; no action available to the submission. | CONTEXT |
| 78 | `open source license` | Section heading; lines 79–81 are audited separately. | CONTEXT |
| 79 | All submissions must be released under the MIT License. | Root and built MIT license plus third-party notices. | PASS |
| 81 | The purpose of this bounty is not simply to reward one implementation—it is to create open infrastructure that anyone can study, improve, and build upon. | Public source includes graph-building code, model lineage, preprocessing, runtime, tests, and evidence. | PASS |
| 83 | `why this matters` | Section heading; lines 84–90 are audited separately. | CONTEXT |
| 84 | Most "AI-powered" browser tools aren't actually running AI in your browser—they upload your data to a remote server for inference. That means every image you check is shared with a third party. | FORM/65 has no upload path or third-party analysis endpoint. | PASS |
| 86 | This bounty asks a harder question: Can we build a detector that's genuinely useful while keeping every image entirely on the user's device? | Ordinary-page QA proves automatic interaction; source audit proves image bytes are only read and inferred locally, never uploaded. | PASS |
| 88 | The challenge extends beyond AI image detection. Modern browser technologies like WebGPU and WebAssembly have only recently made local inference practical. Solving this problem could establish techniques for a new generation of fast, private, browser-native AI applications. | ONNX Runtime Web plus WebGPU in an offscreen extension document. | PASS |
| 90 | If successful, the result will be an open-source foundation for privacy-preserving AI image detection that anyone can use and improve. | Public MIT source and deterministic build path. | PASS |

## Extension and privacy requirements

- [x] Fully open source under the MIT License.
- [x] Native Manifest V3 Google Chrome extension.
- [x] All inference runs inside Chrome with browser-local WebGPU.
- [x] No cloud inference, external inference API, telemetry, or localhost backend.
- [x] No image data is uploaded or sent to a third-party analysis service.
- [x] No Python, Node.js, Flask, or other native process is required at runtime.
- [x] The built extension contains its model and inference runtime and needs no further
      model, weight, or inference-asset download.
- [x] Images on ordinary webpages are discovered and analyzed automatically.
- [x] Every successfully analyzed image receives a visible confidence score.
- [x] Images at or above the fixed `0.65` line are blurred and can be revealed/restored.

## Build and reproducibility requirements

- [x] A clean checkout can install dependencies, fetch the pinned public base model, rebuild
      the final graph, and build the unpacked extension from source.
- [x] The rebuilt graph has SHA-256
      `36e9799c412b8145c320401f56484154a77157f3177fccf0ffadab632d2357e1`.
- [x] Build and installation instructions are complete for a clean evaluator machine.
- [x] The unpacked `dist/` directory is self-contained.
- [x] Static policy tests and clean-profile Chrome end-to-end tests pass.
- [x] Chrome proves additional inference after initial model setup, page-server shutdown, and browser-offline transition.

## Evaluation and anti-circumvention requirements

- [x] Production decisions use exactly `score >= 0.65`.
- [x] Production contains no benchmark hashes, image lookup table, metadata shortcut, or
      evaluation bypass.
- [x] Public holdout evidence exceeds 75% balanced accuracy in clean, web, and hard views.
- [x] Actual Chrome WebGPU evidence exceeds 75% balanced accuracy on the hard public view.
- [x] Public benchmark claims are clearly labeled as proxy evidence rather than an organizer
      result or victory claim.
- [x] Public GitHub repository is reachable and contains the source, license, instructions,
      model lineage, protocol, and machine-readable evidence.
- [ ] The organizer's private benchmark reaches at least 75.0% balanced accuracy at the fixed
      65% threshold. **External gate: only the organizer can check this.**

## Evidence index

- `LICENSE`, `THIRD_PARTY_NOTICES.md`, `third_party/`
- `extension/manifest.json`, `extension/src/`
- `scripts/fetch-base-model.mjs`, `tools/build-patch-model.py`,
  `tools/build-e8-model.py`, `scripts/build-model.mjs`, `scripts/build-extension.mjs`
- `test/static.test.mjs`, `test/byte-lru.test.mjs`, `test/chrome-e2e.mjs`,
  `test/chrome-ordinary-page.mjs`, `test/chrome-correctness.mjs`,
  `test/chrome-offline-http.mjs`, `test/chrome-parity.mjs`
- `README.md`, `MODEL_CARD.md`, `BENCHMARK.md`, `bench/final-holdout-protocol.md`
- `artifacts/final-holdout-*.json`, `artifacts/chrome-*.json`

## Verification run

On 2026-08-16, public code commit `0ebc1afc313b4a34f2e0da7e8f7548c3bb6ebbaa` was
cloned into a new temporary directory. With no local model copied in, the documented commands:

- installed the pinned npm and Python dependency sets;
- downloaded the public Sieve v0.1.0 base asset and matched SHA-256 `872776…6aed`;
- rebuilt the then-current V1 graph at 43,786,037 bytes and exact SHA-256 `460cde…5aab`;
- built a self-contained `dist/` and passed `npm run check` plus all 15 unit/policy tests; and
- passed correctness, stable cacheable/`no-store` HTTP shutdown, ordinary top/frame/data/blob,
  and clean-profile offline Chrome WebGPU tests.

The E8 revision now rebuilds locally at 43,791,090 bytes and SHA-256 `36e979…7e1`; its current
clean-profile suite and post-push fresh-clone rerun are tracked as the final release gate.

The current ordinary-page harness separately proves primed HTTP discovery and inference, then
data/blob mutation discovery and additional inference after server shutdown and the offline
transition. The correctness harness proves bounded transient-fetch recovery and reanalysis when
one URL changes bytes. Their machine-readable results are `artifacts/chrome-ordinary-page.json`
and `artifacts/chrome-correctness.json`.
