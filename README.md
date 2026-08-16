# FORM/65

**One model. One pass. One line.**

FORM/65 is a local AI-image detector for Chrome and the [POIDH local-AI challenge](https://poidh.xyz/arbitrum/bounty/323). It runs one 43.8 MB FP16 ViT-S/16 graph once per image, then applies one fixed decision line: `score >= 0.65`.

Images above the line receive a confidence badge and a reversible blur. There is no cloud inference, API, telemetry, metadata shortcut, settings UI, ensemble, or localhost service.

## Demo

[![FORM/65 demo: local detection, blur, and reveal](artifacts/form65-demo-poster.png)](artifacts/form65-demo.mp4)

The recording uses a clean Chrome profile, one public GPT-ImgEval generated image, one Wikimedia
photo, and the packaged E8 WebGPU extension. The badges, blur, reveal, and restore interaction are
produced by the extension itself; the recording is a UI demonstration, not a benchmark.

## Frozen evidence

E8 was selected with grouped out-of-fold development predictions, frozen, and then run once on
all 1,750 rows of a separate Tiny-GenImage validation shard with zero exact-hash overlap with
development. Chrome was offline before inference and WebGPU was the only execution provider.

| Delivery | AI recall | Real recall | Balanced accuracy |
| --- | ---: | ---: | ---: |
| Clean | 97.37% | 96.34% | **96.86%** |
| Web | 87.43% | 95.09% | **91.26%** |
| JPEG-40 | 85.60% | 92.23% | **88.91%** |

All 5,250 E8 scores were finite WebGPU results from isolated clean profiles. Warm p95 latency
was 62, 42, and 34 ms.

On a separate 1,170-image X-AIGD positive-only audit spanning 13 newer generators, E8 AI recall
was 93.16% clean, 89.66% web, and 88.80% under JPEG-40 delivery. This is recall evidence, not
balanced accuracy.

Protocols, class recalls, limitations, and machine-readable results are in
[BENCHMARK.md](BENCHMARK.md). Model lineage and the promotion-only decision rule are in
[MODEL_CARD.md](MODEL_CARD.md).

## Build

Requirements: Node.js 20.11+, npm, Python 3.11+, and Chrome 116+ with WebGPU.

```sh
npm ci
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r tools/requirements-model.txt
npm run model:fetch
npm run model:build
npm run build
```

The fetch is pinned and hash-checked. The rebuilt candidate must be:

```text
36e9799c412b8145c320401f56484154a77157f3177fccf0ffadab632d2357e1  models/form65-promotion.fp16.onnx
```

To install the unpacked extension:

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode**.
3. Choose **Load unpacked**.
4. Select the built `dist/` directory—the folder that directly contains `manifest.json`.

For the release ZIP, extract it first and select the extracted root directory. The packaged
extension is self-contained and remains offline during inference.

ONNX Runtime's `.wasm` helper is packaged because its WebGPU execution provider requires it for runtime orchestration and CPU-only operators. FORM/65 does not configure a WASM execution-provider fallback.

## Verify

```sh
npm run check
npm test
npm run build
npm run test:eligibility
npm run test:correctness
npm run test:offline-http
npm run test:ordinary
npm run test:chrome
```

`test:eligibility` proves that a small source displayed as a large page image is analyzed while
a genuinely small icon is skipped. `test:correctness` proves recovery from a one-time image fetch
failure and reanalysis when the bytes behind one URL change. `test:offline-http` closes the page
server and switches Chrome
offline before viewport inference of stable cacheable and `no-store` HTTP images. `test:ordinary`
covers top-level and framed HTTP/data/blob images. All paths must receive scores, badges, blur,
and reversible reveal without page errors. The full bounty-to-evidence audit is in
[COMPLIANCE.md](COMPLIANCE.md).

The long parity harness requires an explicit dataset and Python reference; the exact final command is recorded in [BENCHMARK.md](BENCHMARK.md).

## Design

- Pillow-compatible bicubic preprocessing: short side 440, center crop 384.
- One FP16 graph, one offscreen document, one serialized model queue.
- Fixed 65% line, generation-scoped result keys, reversible blur.
- Far HTTP images may retain the extension request's compressed response bytes in a volatile
  LRU capped at 8 MiB/item, 128 MiB total, and 256 items; each entry is deleted only after
  successful analysis. A changing or authenticated URL can return a different response or miss.
- Black, cream, and red; no popup and no decorative surface.

MIT. Third-party model, preprocessing, and runtime notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
