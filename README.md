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

E8 was selected with grouped out-of-fold development predictions, frozen, and then run once on
an independent 1,750-image external shard through the packaged Chrome extension. Chrome was
offline before inference and WebGPU was the only execution provider.

| View | Previous graph | FORM/65 E8 | Delta |
| --- | ---: | ---: | ---: |
| Clean | 91.03% | **96.86%** | **+5.83 pp** |
| Web | 74.23% | **91.26%** | **+17.03 pp** |
| Hard | 71.71% | **88.91%** | **+17.20 pp** |

All 10,500 baseline/candidate scores were finite WebGPU results from isolated clean profiles.
E8 real recall stayed at 96.34%, 95.09%, and 92.23%; warm p95 latency was 62, 42, and 34 ms.

On a separate 1,170-image X-AIGD positive-only audit spanning 13 newer generators, E8 AI recall
was 93.16% clean, 89.66% web, and 88.80% hard. This is recall evidence, not balanced accuracy.

Finally, E8 and the latest public Proofmark release were scored on Proofmark's exact locked
1,749-image bytes. E8 won clean 96.91% to 94.57%, but lost web stress 89.42% to 91.42%. The
comparison is reported because it is decision-relevant; FORM/65 does not claim to beat every
competitor on every public slice.

Protocols, class recalls, limitations, and machine-readable results are in
[BENCHMARK.md](BENCHMARK.md). Model lineage and the promotion-only decision rule are in
[MODEL_CARD.md](MODEL_CARD.md).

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
36e9799c412b8145c320401f56484154a77157f3177fccf0ffadab632d2357e1  models/form65-promotion.fp16.onnx
```

Load `dist/` with Chrome's **Load unpacked** control. The directory is self-contained and remains offline during inference.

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
