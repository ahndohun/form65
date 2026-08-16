"""Apply a frozen E8 head to a feature cache without fitting or cutoff selection."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
from pathlib import Path

import numpy as np
import onnxruntime as ort


THRESHOLD = 0.65
ANCHOR = math.log(THRESHOLD / (1 - THRESHOLD))
DELIVERY_NAMES = ("clean", "web", "hard")


def sigmoid(values):
    values = np.asarray(values, dtype=np.float64)
    output = np.empty_like(values)
    positive = values >= 0
    output[positive] = 1 / (1 + np.exp(-values[positive]))
    exponential = np.exp(values[~positive])
    output[~positive] = exponential / (1 + exponential)
    return output


def scalar_logit(value):
    clipped = min(max(float(value), 1e-7), 1 - 1e-7)
    return math.log(clipped / (1 - clipped))


def folded_head(head):
    if head.get("architecture") != "linear" or len(head.get("layers", [])) != 1:
        raise RuntimeError("audit accepts only the frozen linear E8 head")
    mean = np.asarray(head["mean"], dtype=np.float64)
    scale = np.asarray(head["scale"], dtype=np.float64)
    weights = np.asarray(head["layers"][0]["weights"], dtype=np.float64)
    bias = np.asarray(head["layers"][0]["bias"], dtype=np.float64)
    folded_weights = (weights / scale[:, None]).astype(np.float32)
    folded_bias = (
        bias
        - (mean / scale) @ weights
        + ANCHOR
        - scalar_logit(head["cutoff"])
    ).astype(np.float32)
    return folded_weights, folded_bias


def view_metrics(labels, decisions, deliveries, generators, delivery):
    mask = deliveries == delivery
    ai = mask & (labels == 1)
    real = mask & (labels == 0)
    ai_recall = float(decisions[ai].mean())
    real_recall = float((~decisions[real]).mean())
    generator_recall = {}
    for generator in sorted(set(generators[ai])):
        group = ai & (generators == generator)
        generator_recall[str(generator)] = {
            "n": int(group.sum()), "recall": float(decisions[group].mean())
        }
    return {
        "aiRecall": ai_recall,
        "realRecall": real_recall,
        "balancedAccuracy": (ai_recall + real_recall) / 2,
        "generatorRecall": generator_recall,
    }


def bootstrap(labels, deliveries, baseline, candidate, delivery, repetitions=5000):
    ai = np.flatnonzero((deliveries == delivery) & (labels == 1))
    real = np.flatnonzero((deliveries == delivery) & (labels == 0))
    rng = np.random.default_rng(6800 + delivery)
    values = np.empty(repetitions, dtype=np.float64)
    for index in range(repetitions):
        chosen_ai = rng.choice(ai, len(ai), replace=True)
        chosen_real = rng.choice(real, len(real), replace=True)
        base_ai = baseline[chosen_ai].mean()
        base_real = (~baseline[chosen_real]).mean()
        new_ai = candidate[chosen_ai].mean()
        new_real = (~candidate[chosen_real]).mean()
        values[index] = (new_ai + new_real - base_ai - base_real) / 2
    return [float(value) for value in np.quantile(values, [0.025, 0.975])]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--cache", type=Path, required=True)
    parser.add_argument("--head", type=Path, required=True)
    parser.add_argument("--head-model", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--role", choices=("development", "external"), required=True)
    arguments = parser.parse_args()

    cache = np.load(arguments.cache)
    features = cache["features"].astype(np.float32)
    baseline_logits = cache["baseline_logits"].astype(np.float32)
    labels = cache["labels"].astype(np.int64)
    deliveries = cache["deliveries"].astype(np.int64)
    generators = cache["generators"].astype(str)
    head = json.loads(arguments.head.read_text())
    weights, bias = folded_head(head)
    numpy_rescue = (features @ weights + bias).reshape(-1).astype(np.float32)
    numpy_candidate = np.maximum(baseline_logits, numpy_rescue)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    options.inter_op_num_threads = 1
    head_session = ort.InferenceSession(
        str(arguments.head_model), options, providers=["CPUExecutionProvider"]
    )
    candidate_logits = head_session.run(
        ["logit"],
        {"features": features, "baseline_logit": baseline_logits.reshape(-1, 1)},
    )[0].reshape(-1).astype(np.float32)
    baseline_decisions = sigmoid(baseline_logits) >= THRESHOLD
    candidate_decisions = sigmoid(candidate_logits) >= THRESHOLD

    views = {}
    for delivery, name in enumerate(DELIVERY_NAMES):
        baseline = view_metrics(labels, baseline_decisions, deliveries, generators, delivery)
        candidate = view_metrics(labels, candidate_decisions, deliveries, generators, delivery)
        views[name] = {
            "baseline": baseline,
            "candidate": candidate,
            "balancedAccuracyDelta": candidate["balancedAccuracy"] - baseline["balancedAccuracy"],
            "pairedBootstrapDelta95": bootstrap(
                labels, deliveries, baseline_decisions, candidate_decisions, delivery
            ),
            "promotedAi": int(
                ((deliveries == delivery) & (labels == 1) & ~baseline_decisions & candidate_decisions).sum()
            ),
            "promotedReal": int(
                ((deliveries == delivery) & (labels == 0) & ~baseline_decisions & candidate_decisions).sum()
            ),
        }
    gates = {
        "allFinite": bool(np.isfinite(numpy_rescue).all() and np.isfinite(candidate_logits).all()),
        "allViewsAtLeast0.80": all(
            views[name]["candidate"]["balancedAccuracy"] >= 0.80 for name in DELIVERY_NAMES
        ),
        "realRecallAtLeast0.90": all(
            views[name]["candidate"]["realRecall"] >= 0.90 for name in DELIVERY_NAMES
        ),
        "aiRecallNeverRegresses": all(
            views[name]["candidate"]["aiRecall"] >= views[name]["baseline"]["aiRecall"]
            for name in DELIVERY_NAMES
        ),
        "generatorRecallNeverRegresses": all(
            views[name]["candidate"]["generatorRecall"][generator]["recall"]
            >= views[name]["baseline"]["generatorRecall"][generator]["recall"]
            for name in DELIVERY_NAMES
            for generator in views[name]["baseline"]["generatorRecall"]
        ),
    }
    report = {
        "experiment": "E8",
        "role": arguments.role,
        "cacheSha256": hashlib.sha256(arguments.cache.read_bytes()).hexdigest(),
        "headSha256": hashlib.sha256(arguments.head.read_bytes()).hexdigest(),
        "headModelSha256": hashlib.sha256(arguments.head_model.read_bytes()).hexdigest(),
        "numpyHeadMaxLogitDelta": float(np.max(np.abs(numpy_candidate - candidate_logits))),
        "examples": len(labels),
        "views": views,
        "gate": gates,
        "passed": all(gates.values()),
    }
    arguments.output.parent.mkdir(parents=True, exist_ok=True)
    arguments.output.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
