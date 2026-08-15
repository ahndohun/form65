"""Score the base Sieve head and a fused candidate in one backbone pass."""

from __future__ import annotations

import argparse
import io
import json
import re
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--eval-root", type=Path, required=True)
    parser.add_argument("--manifest", type=Path, action="append", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--views", default="clean,web,hard")
    parser.add_argument("--batch-size", type=int, default=16)
    parser.add_argument("--threads", type=int, default=8)
    return parser.parse_args()


def load_rows(arguments: argparse.Namespace) -> list[dict]:
    rows, seen = [], set()
    for manifest in arguments.manifest:
        for line in manifest.read_text().splitlines():
            row = json.loads(line)
            # Some archives reuse a short stem in different directories.  The
            # manifest path (or frozen content hash) is the actual image
            # identity; source + orig_id can silently drop distinct files.
            key = row.get("sha256", row["path"])
            if key in seen:
                continue
            seen.add(key)
            path = arguments.eval_root / row["path"]
            if not path.is_file():
                raise FileNotFoundError(path)
            rows.append({**row, "absolute_path": str(path)})
    return sorted(rows, key=lambda row: (row["label"], row["source"], row["orig_id"]))


def web_view(image: Image.Image, view: str) -> Image.Image:
    if view == "clean":
        return image
    target, quality = (768, 60) if view == "web" else (512, 40)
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


def preprocess(path: str, view: str) -> np.ndarray:
    with Image.open(path) as opened:
        image = opened.convert("RGB")
    image = web_view(image, view)
    width, height = image.size
    scale = 440 / min(width, height)
    resized_width = max(384, round(width * scale))
    resized_height = max(384, round(height * scale))
    image = image.resize((resized_width, resized_height), Image.Resampling.BICUBIC)
    left = (resized_width - 384) // 2
    top = (resized_height - 384) // 2
    pixels = np.asarray(
        image.crop((left, top, left + 384, top + 384)), dtype=np.float32
    ) / 255.0
    pixels = (pixels - np.asarray([0.485, 0.456, 0.406], dtype=np.float32)) / np.asarray(
        [0.229, 0.224, 0.225], dtype=np.float32
    )
    return pixels.transpose(2, 0, 1)


def sigmoid(values: np.ndarray) -> np.ndarray:
    values = np.asarray(values, dtype=np.float64)
    output = np.empty_like(values)
    positive = values >= 0
    output[positive] = 1 / (1 + np.exp(-values[positive]))
    exponential = np.exp(values[~positive])
    output[~positive] = exponential / (1 + exponential)
    return output


def metrics(labels: np.ndarray, scores: np.ndarray) -> dict:
    prediction = scores >= 0.65
    fake = labels == 1
    real = labels == 0
    fake_recall = float(prediction[fake].mean())
    real_recall = float((~prediction[real]).mean())
    return {
        "n": int(len(labels)),
        "fakeRecall": fake_recall,
        "realRecall": real_recall,
        "balancedAccuracy": (fake_recall + real_recall) / 2,
    }


def platform_name(row: dict) -> str | None:
    match = re.search(r"_(reddit|twitter|facebook)_", row["orig_id"].lower())
    return match.group(1) if match else None


def bootstrap_delta(
    labels: np.ndarray, base_scores: np.ndarray, form_scores: np.ndarray, repetitions: int = 2000
) -> list[float]:
    fake = np.flatnonzero(labels == 1)
    real = np.flatnonzero(labels == 0)
    rng = np.random.default_rng(65)
    values = []
    for _ in range(repetitions):
        indices = np.concatenate(
            [rng.choice(fake, len(fake), replace=True), rng.choice(real, len(real), replace=True)]
        )
        values.append(
            metrics(labels[indices], form_scores[indices])["balancedAccuracy"]
            - metrics(labels[indices], base_scores[indices])["balancedAccuracy"]
        )
    return [float(value) for value in np.quantile(values, [0.025, 0.975])]


def main() -> None:
    arguments = parse_args()
    rows = load_rows(arguments)
    labels = np.asarray([int(row["label"] == "ai") for row in rows], dtype=np.int64)
    options = ort.SessionOptions()
    options.intra_op_num_threads = arguments.threads
    options.inter_op_num_threads = 1
    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    session = ort.InferenceSession(
        str(arguments.model), options, providers=["CPUExecutionProvider"]
    )
    if not {"logit", "form65.base_logit"}.issubset(
        {output.name for output in session.get_outputs()}
    ):
        raise RuntimeError("evaluation model must expose both logits")

    report = {"model": str(arguments.model), "images": len(rows), "views": {}}
    output_rows = []
    for view in arguments.views.split(","):
        base_scores, candidate_scores, patch_scores = [], [], []
        started = time.time()
        for start in range(0, len(rows), arguments.batch_size):
            batch_rows = rows[start : start + arguments.batch_size]
            batch = np.stack([preprocess(row["absolute_path"], view) for row in batch_rows])
            requested = ["logit", "form65.base_logit"]
            if "form65.patch_logit" in {output.name for output in session.get_outputs()}:
                requested.append("form65.patch_logit")
            outputs = session.run(requested, {session.get_inputs()[0].name: batch})
            candidate_logit, base_logit = outputs[:2]
            base_scores.extend(sigmoid(base_logit.reshape(-1) + 0.88))
            candidate_scores.extend(sigmoid(candidate_logit.reshape(-1)))
            if len(outputs) == 3:
                patch_scores.extend(sigmoid(outputs[2].reshape(-1)))
            end = min(len(rows), start + arguments.batch_size)
            if end % 160 == 0 or end == len(rows):
                print(f"\r{view} {end}/{len(rows)}", end="", flush=True)
        print()
        base_scores = np.asarray(base_scores)
        candidate_scores = np.asarray(candidate_scores)
        patch_scores = np.asarray(patch_scores) if patch_scores else None
        view_report = {
            "base": metrics(labels, base_scores),
            "candidate": metrics(labels, candidate_scores),
            "pairedBootstrapDelta95": bootstrap_delta(
                labels, base_scores, candidate_scores
            ),
            "meanEndToEndMs": 1000 * (time.time() - started) / len(rows),
            "generatorRecall": {},
        }
        if patch_scores is not None:
            view_report["patch"] = metrics(labels, patch_scores)
        platforms = sorted({platform_name(row) for row in rows} - {None})
        if platforms:
            view_report["platformMetrics"] = {}
            for platform in platforms:
                mask = np.asarray([platform_name(row) == platform for row in rows])
                if len(set(labels[mask])) < 2:
                    continue
                platform_report = {
                    "n": int(mask.sum()),
                    "base": metrics(labels[mask], base_scores[mask]),
                    "candidate": metrics(labels[mask], candidate_scores[mask]),
                }
                if patch_scores is not None:
                    platform_report["patch"] = metrics(
                        labels[mask], patch_scores[mask]
                    )
                view_report["platformMetrics"][platform] = platform_report
        for generator in sorted({row.get("generator") for row in rows if row["label"] == "ai"}):
            mask = np.asarray([row.get("generator") == generator for row in rows])
            view_report["generatorRecall"][generator] = {
                "n": int(mask.sum()),
                "base": float((base_scores[mask] >= 0.65).mean()),
                "candidate": float((candidate_scores[mask] >= 0.65).mean()),
            }
            if patch_scores is not None:
                view_report["generatorRecall"][generator]["patch"] = float(
                    (patch_scores[mask] >= 0.65).mean()
                )
        report["views"][view] = view_report
        for index, row in enumerate(rows):
            output_rows.append(
                {
                    "view": view,
                    "source": row["source"],
                    "generator": row.get("generator"),
                    "label": row["label"],
                    "origId": row["orig_id"],
                    "baseScore": float(base_scores[index]),
                    "candidateScore": float(candidate_scores[index]),
                    "patchScore": (
                        float(patch_scores[index]) if patch_scores is not None else None
                    ),
                }
            )
    report["rows"] = output_rows
    arguments.output.parent.mkdir(parents=True, exist_ok=True)
    arguments.output.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({**report, "rows": None}, indent=2))


if __name__ == "__main__":
    main()
