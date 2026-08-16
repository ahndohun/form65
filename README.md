# FORM/65

**One model. One pass. One line.**

FORM/65 is a local AI-image detector for Chrome and the [POIDH local-AI challenge](https://poidh.xyz/arbitrum/bounty/323). It runs one 43.8 MB FP16 ViT-S/16 graph once per image, then applies one fixed decision line: `score >= 0.65`.

Images above the line receive a confidence badge and a reversible blur. There is no cloud inference, API, telemetry, metadata shortcut, settings UI, ensemble, or localhost service.

This is a submission candidate. No organizer-private score, first place, or payment is claimed.

## Demo

[![FORM/65 demo: local detection, blur, and reveal](artifacts/form65-demo-poster.png)](artifacts/form65-demo.mp4)

The 21-second recording uses a clean Chrome profile, the packaged WebGPU extension, and the
first eight rows of a fixed public [GPT-ImgEval](https://huggingface.co/datasets/Yejy53/GPT-ImgEval)
slice—no score-based selection. The network is disabled before the visible inference sequence.

## Frozen evidence

The model and protocol were frozen before opening a final holdout of 300 GPT-4o images and 300 Open Images photographs. All 600 files passed an exact and perceptual duplicate audit against 5,943 development images.

| View | Calibrated Sieve | FORM/65 | Delta | Paired 95% interval |
| --- | ---: | ---: | ---: | ---: |
| Clean | 90.33% | **93.50%** | **+3.17 pp** | +1.00 to +5.33 pp |
| Web | 78.00% | **82.67%** | **+4.67 pp** | +2.50 to +6.83 pp |
| Hard | 71.83% | **78.17%** | **+6.33 pp** | +4.00 to +8.83 pp |

The production extension then scored the same 600 files after Chrome was switched offline:

- WebGPU was the only execution provider.
- 597/600 decisions matched the Python reference: **99.5% parity**.
- Chrome balanced accuracy was **93.33%**, versus **93.50%** in Python.
- On the Hard delivery view, Chrome retained **78.17%** balanced accuracy with **594/600 (99.0%)** decision parity and zero accuracy drop from Python.
- Warm mean latency was **67.9 ms/image**; median 69 ms and p95 87 ms on an Apple M5 Max with Chrome 151.

The frozen protocol, class recalls, limitations, and machine-readable results are in [BENCHMARK.md](BENCHMARK.md). Model lineage and the promotion-only decision rule are in [MODEL_CARD.md](MODEL_CARD.md).

## Build

Requirements: Node.js 20+, npm, Python 3.11+, and Chrome 116+ with WebGPU.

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
460cde260bdb5a476a2b972bbf1471bf9563866da7caabf3b2cfa72950e65aab  models/form65-promotion.fp16.onnx
```

Load `dist/` with Chrome's **Load unpacked** control. The directory is self-contained and remains offline during inference.

ONNX Runtime's `.wasm` helper is packaged because its WebGPU execution provider requires it for runtime orchestration and CPU-only operators. FORM/65 does not configure a WASM execution-provider fallback.

## Verify

```sh
npm run check
npm test
npm run build
npm run test:correctness
npm run test:offline-http
npm run test:ordinary
npm run test:chrome
```

`test:correctness` proves recovery from a one-time image fetch failure and reanalysis when the
bytes behind one URL change. `test:offline-http` closes the page server and switches Chrome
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
