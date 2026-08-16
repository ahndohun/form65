"""Freeze CPU references and exact web/hard bytes for the E8 Chrome external audit."""

from __future__ import annotations

import hashlib
import json
import math
import shutil
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image


HERE = Path(__file__).resolve().parent
DATASET = Path("/private/tmp/form65-promotion-stability/external")
CACHE = Path("/private/tmp/form65-e8-external-features.npz")
HEAD_MODEL = Path("/private/tmp/form65-e8-head-only.onnx")
OUTPUT_ROOT = Path("/private/tmp/form65-e8-chrome-external")
EXPECTED = {
    DATASET / "manifest.jsonl": "d600bf46051e5c20cf8d58b37494dbe3456e15efc170e7c0ccf8dd83642aface",
    CACHE: "a118b76233f74f27171cff21a1110f50e2542d35f2087fa6b551659361d80831",
    HEAD_MODEL: "039dfae98ab6d4d79673925c8d7e189d87512abe7829115529867d11ba8bf8af",
}
DELIVERIES = ("clean", "web", "hard")


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def sigmoid(values: np.ndarray) -> np.ndarray:
    values = np.asarray(values, dtype=np.float64)
    output = np.empty_like(values)
    positive = values >= 0
    output[positive] = 1 / (1 + np.exp(-values[positive]))
    exponential = np.exp(values[~positive])
    output[~positive] = exponential / (1 + exponential)
    return output


def metrics(labels: np.ndarray, decisions: np.ndarray) -> dict[str, float]:
    ai = labels == 1
    real = labels == 0
    ai_recall = float(decisions[ai].mean())
    real_recall = float((~decisions[real]).mean())
    return {
        "aiRecall": ai_recall,
        "realRecall": real_recall,
        "balancedAccuracy": (ai_recall + real_recall) / 2,
    }


def materialize(source: Path, destination: Path, delivery: str) -> None:
    target_size, quality = (768, 60) if delivery == "web" else (512, 40)
    with Image.open(source) as opened:
        image = opened.convert("RGB")
    longest = max(image.size)
    if longest > target_size:
        scale = target_size / longest
        image = image.resize(
            (max(1, round(image.width * scale)), max(1, round(image.height * scale))),
            Image.Resampling.BILINEAR,
        )
    destination.parent.mkdir(parents=True, exist_ok=True)
    image.save(destination, format="JPEG", quality=quality)


def main() -> None:
    for path, expected in EXPECTED.items():
        actual = sha256(path)
        if actual != expected:
            raise RuntimeError(f"SHA mismatch for {path}: expected {expected}, got {actual}")

    manifest = [
        json.loads(line)
        for line in (DATASET / "manifest.jsonl").read_text().splitlines()
        if line
    ]
    if len(manifest) != 1750:
        raise RuntimeError(f"expected 1750 manifest rows, got {len(manifest)}")
    manifest_by_index = {int(row["rowIndex"]): row for row in manifest}
    if len(manifest_by_index) != len(manifest):
        raise RuntimeError("duplicate rowIndex in manifest")

    cache = np.load(CACHE)
    features = cache["features"].astype(np.float32)
    baseline_logits = cache["baseline_logits"].astype(np.float32)
    labels = cache["labels"].astype(np.int64)
    delivery_indices = cache["deliveries"].astype(np.int64)
    row_indices = cache["row_indices"].astype(np.int64)
    generators = cache["generators"].astype(str)
    if features.shape != (5250, 1153) or len(baseline_logits) != 5250:
        raise RuntimeError(f"unexpected cache shapes: {features.shape}, {baseline_logits.shape}")

    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(
        str(HEAD_MODEL), options, providers=["CPUExecutionProvider"]
    )
    candidate_logits = session.run(
        ["logit"],
        {"features": features, "baseline_logit": baseline_logits.reshape(-1, 1)},
    )[0].reshape(-1)
    baseline_scores = sigmoid(baseline_logits)
    candidate_scores = sigmoid(candidate_logits)

    for delivery in ("web", "hard"):
        destination_root = OUTPUT_ROOT / delivery
        shutil.rmtree(destination_root, ignore_errors=True)
        for row in manifest:
            source = DATASET / row["path"]
            destination = destination_root / row["path"]
            materialize(source, destination, delivery)

    transform_manifest = []
    reports = {}
    for delivery_index, delivery in enumerate(DELIVERIES):
        mask = delivery_indices == delivery_index
        positions = np.flatnonzero(mask)
        if len(positions) != len(manifest):
            raise RuntimeError(f"unexpected {delivery} row count: {len(positions)}")
        reference_rows = {"baseline": [], "candidate": []}
        view_labels = labels[positions]
        for position in positions:
            row = manifest_by_index[int(row_indices[position])]
            expected_label = 1 if row["label"] == "ai" else 0
            if labels[position] != expected_label or generators[position] != row["generator"]:
                raise RuntimeError(f"cache identity mismatch at {delivery}:{row['rowIndex']}")
            file_name = Path(row["path"]).name
            relative = f"{row['label']}/{file_name}"
            source = DATASET / row["path"] if delivery == "clean" else OUTPUT_ROOT / delivery / row["path"]
            transform_manifest.append(
                {
                    "delivery": delivery,
                    "rowIndex": row["rowIndex"],
                    "file": relative,
                    "label": expected_label,
                    "generator": row["generator"],
                    "bytes": source.stat().st_size,
                    "sha256": sha256(source),
                }
            )
            for kind, scores in (
                ("baseline", baseline_scores),
                ("candidate", candidate_scores),
            ):
                score = float(scores[position])
                reference_rows[kind].append(
                    {
                        "file": relative,
                        "label": expected_label,
                        "score": score,
                        "decision": score >= 0.65,
                        "rowIndex": row["rowIndex"],
                        "generator": row["generator"],
                    }
                )
        reports[delivery] = {}
        for kind in ("baseline", "candidate"):
            decisions = np.asarray(
                [row["decision"] for row in reference_rows[kind]], dtype=bool
            )
            report = {
                "experiment": "E8-Chrome-external",
                "role": "CPU diagnostic reference only",
                "kind": kind,
                "delivery": delivery,
                "threshold": 0.65,
                "images": len(reference_rows[kind]),
                "metrics": metrics(view_labels, decisions),
                "rows": reference_rows[kind],
            }
            path = HERE / f"chrome-external-reference-{kind}-{delivery}.json"
            path.write_text(json.dumps(report, indent=2) + "\n")
            reports[delivery][kind] = report["metrics"]

    identity = hashlib.sha256()
    for row in transform_manifest:
        identity.update(
            f"{row['delivery']}\0{row['rowIndex']}\0{row['file']}\0{row['sha256']}\n".encode()
        )
    report = {
        "experiment": "E8-Chrome-external",
        "dataset": str(DATASET),
        "outputRoot": str(OUTPUT_ROOT),
        "manifestSha256": EXPECTED[DATASET / "manifest.jsonl"],
        "cacheSha256": EXPECTED[CACHE],
        "headModelSha256": EXPECTED[HEAD_MODEL],
        "rowsPerDelivery": len(manifest),
        "examples": len(transform_manifest),
        "counts": {
            "ai": sum(row["label"] == "ai" for row in manifest),
            "real": sum(row["label"] == "real" for row in manifest),
        },
        "materializedIdentitySha256": identity.hexdigest(),
        "cpuDiagnosticMetrics": reports,
        "materialized": transform_manifest,
    }
    (HERE / "chrome-external-materialization.json").write_text(
        json.dumps(report, indent=2) + "\n"
    )
    print(
        json.dumps(
            {
                **report,
                "materialized": None,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
