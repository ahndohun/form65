"""Check that the embedded E8 graph matches the frozen cache/head formula."""

from __future__ import annotations

import argparse
import importlib.util
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort


def load_module(path: Path, name: str):
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise RuntimeError(path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def session(path: Path, threads: int):
    options = ort.SessionOptions()
    options.intra_op_num_threads = threads
    options.inter_op_num_threads = 1
    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    return ort.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--feature-model", type=Path, required=True)
    parser.add_argument("--candidate-model", type=Path, required=True)
    parser.add_argument("--head-model", type=Path, required=True)
    parser.add_argument("--head", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--batch-size", type=int, default=8)
    parser.add_argument("--threads", type=int, default=8)
    arguments = parser.parse_args()

    repo = Path(__file__).resolve().parents[2]
    reference = load_module(repo / "bench" / "score-files.py", "form65_score_files")
    audit = load_module(Path(__file__).with_name("audit.py"), "form65_e8_audit")
    head = json.loads(arguments.head.read_text())
    weights, bias = audit.folded_head(head)
    feature_session = session(arguments.feature_model, arguments.threads)
    candidate_session = session(arguments.candidate_model, arguments.threads)
    head_session = session(arguments.head_model, arguments.threads)
    paths = sorted(
        path
        for path in (repo / "release" / "demo-assets").iterdir()
        if path.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}
        and "contact" not in path.name
    )

    rows = []
    for delivery in ("clean", "web", "hard"):
        for start in range(0, len(paths), arguments.batch_size):
            batch_paths = paths[start : start + arguments.batch_size]
            batch = np.stack(
                [reference.preprocess(path, "official", delivery) for path in batch_paths]
            )
            feature_logit, features = feature_session.run(
                ["logit", "form65.features"],
                {feature_session.get_inputs()[0].name: batch},
            )
            embedded = candidate_session.run(
                ["logit"], {candidate_session.get_inputs()[0].name: batch}
            )[0]
            head_only = head_session.run(
                ["logit"],
                {
                    "features": features.astype(np.float32),
                    "baseline_logit": feature_logit.astype(np.float32),
                },
            )[0]
            formula_rescue = features.astype(np.float32) @ weights + bias
            formula = np.maximum(feature_logit.astype(np.float32), formula_rescue)
            for index, path in enumerate(batch_paths):
                formula_value = float(formula[index, 0])
                embedded_value = float(embedded[index, 0])
                rows.append(
                    {
                        "file": path.name,
                        "delivery": delivery,
                        "formulaLogit": formula_value,
                        "headOnlyLogit": float(head_only[index, 0]),
                        "embeddedLogit": embedded_value,
                        "absoluteDelta": abs(float(head_only[index, 0]) - embedded_value),
                        "numpyAbsoluteDelta": abs(formula_value - embedded_value),
                        "decisionMatch": (formula_value >= 0.6190392084062236)
                        == (embedded_value >= 0.6190392084062236),
                    }
                )
    max_delta = max(row["absoluteDelta"] for row in rows)
    numpy_max_delta = max(row["numpyAbsoluteDelta"] for row in rows)
    parity = sum(row["decisionMatch"] for row in rows)
    report = {
        "experiment": "E8",
        "rows": len(rows),
        "maxLogitDelta": max_delta,
        "numpyMaxLogitDelta": numpy_max_delta,
        "decisionParity": parity / len(rows),
        "gate": {"headOnlyMaxLogitDeltaAtMost1e-7": max_delta <= 1e-7, "decisionParity100Percent": parity == len(rows)},
        "passed": max_delta <= 1e-7 and parity == len(rows),
        "details": rows,
    }
    arguments.output.parent.mkdir(parents=True, exist_ok=True)
    arguments.output.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({**report, "details": None}, indent=2))


if __name__ == "__main__":
    main()
