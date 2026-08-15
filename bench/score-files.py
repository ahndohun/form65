"""Score a real/ai directory with the exact Pillow reference preprocessing."""

from __future__ import annotations

import argparse
import io
import json
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image


THRESHOLD = 0.65
INPUT_SIZE = 384
MEAN = np.asarray([0.485, 0.456, 0.406], dtype=np.float32)
STD = np.asarray([0.229, 0.224, 0.225], dtype=np.float32)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--dataset", type=Path)
    parser.add_argument("--ai-dir", type=Path)
    parser.add_argument("--real-dir", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--batch-size", type=int, default=16)
    parser.add_argument("--threads", type=int, default=8)
    parser.add_argument(
        "--view", choices=("official", "squash"), default="official"
    )
    parser.add_argument(
        "--delivery", choices=("clean", "web", "hard"), default="clean"
    )
    parser.add_argument(
        "--logit-bias",
        type=float,
        default=0.0,
        help="Fixed calibration bias applied before the sigmoid.",
    )
    return parser.parse_args()


def delivery_view(image: Image.Image, delivery: str) -> Image.Image:
    if delivery == "clean":
        return image
    target, quality = (768, 60) if delivery == "web" else (512, 40)
    width, height = image.size
    longest = max(width, height)
    if longest > target:
        scale = target / longest
        image = image.resize(
            (max(1, round(width * scale)), max(1, round(height * scale))),
            Image.Resampling.BILINEAR,
        )
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", quality=quality)
    buffer.seek(0)
    return Image.open(buffer).convert("RGB")


def preprocess(
    path: Path, view: str = "official", delivery: str = "clean"
) -> np.ndarray:
    with Image.open(path) as opened:
        image = opened.convert("RGB")
    image = delivery_view(image, delivery)
    if view == "squash":
        image = image.resize(
            (INPUT_SIZE, INPUT_SIZE), Image.Resampling.BICUBIC
        )
        pixels = np.asarray(image, dtype=np.float32) / 255.0
        return ((pixels - MEAN) / STD).transpose(2, 0, 1)
    width, height = image.size
    scale = 440 / min(width, height)
    resized_width = max(INPUT_SIZE, round(width * scale))
    resized_height = max(INPUT_SIZE, round(height * scale))
    image = image.resize((resized_width, resized_height), Image.Resampling.BICUBIC)
    left = (resized_width - INPUT_SIZE) // 2
    top = (resized_height - INPUT_SIZE) // 2
    pixels = np.asarray(
        image.crop((left, top, left + INPUT_SIZE, top + INPUT_SIZE)), dtype=np.float32
    ) / 255.0
    return ((pixels - MEAN) / STD).transpose(2, 0, 1)


def sigmoid(values: np.ndarray) -> np.ndarray:
    values = np.asarray(values, dtype=np.float64)
    output = np.empty_like(values)
    positive = values >= 0
    output[positive] = 1 / (1 + np.exp(-values[positive]))
    exponential = np.exp(values[~positive])
    output[~positive] = exponential / (1 + exponential)
    return output


def main() -> None:
    arguments = parse_args()
    if arguments.dataset is not None:
        directories = {
            "real": arguments.dataset / "real",
            "ai": arguments.dataset / "ai",
        }
    elif arguments.ai_dir is not None and arguments.real_dir is not None:
        directories = {"real": arguments.real_dir, "ai": arguments.ai_dir}
    else:
        raise RuntimeError("provide --dataset or both --ai-dir and --real-dir")
    rows = []
    for label_name, label in (("real", 0), ("ai", 1)):
        directory = directories[label_name]
        for path in sorted(directory.iterdir()):
            if path.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}:
                rows.append((path, label, label_name))

    options = ort.SessionOptions()
    options.intra_op_num_threads = arguments.threads
    options.inter_op_num_threads = 1
    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    session = ort.InferenceSession(
        str(arguments.model), options, providers=["CPUExecutionProvider"]
    )
    input_name = session.get_inputs()[0].name
    output_names = [output.name for output in session.get_outputs()]
    output_name = "logit" if "logit" in output_names else output_names[0]

    scores = []
    started = time.time()
    for start in range(0, len(rows), arguments.batch_size):
        batch_rows = rows[start : start + arguments.batch_size]
        batch = np.stack(
            [
                preprocess(path, arguments.view, arguments.delivery)
                for path, _, _ in batch_rows
            ]
        )
        logits = session.run([output_name], {input_name: batch})[0].reshape(-1)
        scores.extend(sigmoid(logits + arguments.logit_bias))
        end = min(len(rows), start + arguments.batch_size)
        if end % 100 == 0 or end == len(rows):
            print(f"\r{end}/{len(rows)}", end="", flush=True)
    print()

    scores = np.asarray(scores)
    labels = np.asarray([label for _, label, _ in rows], dtype=np.int64)
    predicted = scores >= THRESHOLD
    fake = labels == 1
    real = labels == 0
    fake_recall = float(predicted[fake].mean())
    real_recall = float((~predicted[real]).mean())
    report = {
        "model": str(arguments.model),
        "dataset": str(arguments.dataset) if arguments.dataset else None,
        "aiDirectory": str(directories["ai"]),
        "realDirectory": str(directories["real"]),
        "images": len(rows),
        "threshold": THRESHOLD,
        "view": arguments.view,
        "delivery": arguments.delivery,
        "logitBias": arguments.logit_bias,
        "metrics": {
            "fakeRecall": fake_recall,
            "realRecall": real_recall,
            "balancedAccuracy": (fake_recall + real_recall) / 2,
            "meanEndToEndMs": 1000 * (time.time() - started) / len(rows),
        },
        "rows": [
            {
                "file": f"{label_name}/{path.name}",
                "label": int(label),
                "score": float(scores[index]),
                "decision": bool(scores[index] >= THRESHOLD),
            }
            for index, (path, label, label_name) in enumerate(rows)
        ],
    }
    arguments.output.parent.mkdir(parents=True, exist_ok=True)
    arguments.output.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({**report, "rows": None}, indent=2))


if __name__ == "__main__":
    main()
