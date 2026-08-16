"""Extract grouped E8 features with bounded batches and exact reference preprocessing."""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort


DELIVERIES = ("clean", "web", "hard")
FEATURE_NAME = "form65.features"


def load_reference(repo: Path):
    path = repo / "bench" / "score-files.py"
    spec = importlib.util.spec_from_file_location("form65_score_files", path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot import {path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--metadata", type=Path, required=True)
    parser.add_argument("--batch-size", type=int, default=16)
    parser.add_argument("--threads", type=int, default=8)
    arguments = parser.parse_args()

    repo = Path(__file__).resolve().parents[2]
    reference = load_reference(repo)
    manifest_path = arguments.dataset / "manifest.jsonl"
    rows = [json.loads(line) for line in manifest_path.read_text().splitlines() if line]
    for row in rows:
        row["absolutePath"] = arguments.dataset / row["path"]
        if not row["absolutePath"].is_file():
            raise FileNotFoundError(row["absolutePath"])

    options = ort.SessionOptions()
    options.intra_op_num_threads = arguments.threads
    options.inter_op_num_threads = 1
    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    session = ort.InferenceSession(
        str(arguments.model), options, providers=["CPUExecutionProvider"]
    )
    required = {"logit", FEATURE_NAME}
    if not required.issubset({output.name for output in session.get_outputs()}):
        raise RuntimeError(f"research model must expose {sorted(required)}")
    input_name = session.get_inputs()[0].name

    features, logits, labels, deliveries, row_indices, generators = [], [], [], [], [], []
    repeat_exact = True
    started = time.time()
    for delivery_index, delivery in enumerate(DELIVERIES):
        for start in range(0, len(rows), arguments.batch_size):
            batch_rows = rows[start : start + arguments.batch_size]
            batch = np.stack(
                [reference.preprocess(row["absolutePath"], "official", delivery) for row in batch_rows]
            )
            batch_logit, batch_features = session.run(
                ["logit", FEATURE_NAME], {input_name: batch}
            )
            if start == 0:
                repeat_logit, repeat_features = session.run(
                    ["logit", FEATURE_NAME], {input_name: batch}
                )
                repeat_exact = repeat_exact and np.array_equal(
                    batch_logit, repeat_logit
                ) and np.array_equal(batch_features, repeat_features)
            if not np.isfinite(batch_logit).all() or not np.isfinite(batch_features).all():
                raise RuntimeError(f"non-finite output in {delivery} batch {start}")
            features.append(batch_features.astype(np.float32, copy=False))
            logits.append(batch_logit.reshape(-1).astype(np.float32, copy=False))
            labels.extend(int(row["label"] == "ai") for row in batch_rows)
            deliveries.extend([delivery_index] * len(batch_rows))
            row_indices.extend(row["rowIndex"] for row in batch_rows)
            generators.extend(row["generator"] for row in batch_rows)
        print(f"{delivery}: {len(rows)} rows")

    arguments.output.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(
        arguments.output,
        features=np.concatenate(features),
        baseline_logits=np.concatenate(logits),
        labels=np.asarray(labels, dtype=np.int8),
        deliveries=np.asarray(deliveries, dtype=np.int8),
        row_indices=np.asarray(row_indices, dtype=np.int32),
        generators=np.asarray(generators),
    )
    metadata = {
        "experiment": "E8",
        "model": str(arguments.model),
        "modelSha256": sha256(arguments.model),
        "manifestSha256": sha256(manifest_path),
        "rows": len(rows),
        "examples": len(rows) * len(DELIVERIES),
        "featureWidth": 1153,
        "deliveries": list(DELIVERIES),
        "allFinite": True,
        "repeatExact": repeat_exact,
        "cacheSha256": sha256(arguments.output),
        "seconds": time.time() - started,
    }
    arguments.metadata.parent.mkdir(parents=True, exist_ok=True)
    arguments.metadata.write_text(json.dumps(metadata, indent=2) + "\n")
    print(json.dumps(metadata, indent=2))


if __name__ == "__main__":
    main()
