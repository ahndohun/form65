"""Fit and grouped-OOF audit the two preregistered E8 rescue heads."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
from pathlib import Path

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.neural_network import MLPClassifier
from sklearn.preprocessing import StandardScaler


THRESHOLD = 0.65
ANCHOR = math.log(THRESHOLD / (1 - THRESHOLD))
DELIVERY_NAMES = ("clean", "web", "hard")


def sigmoid(values: np.ndarray) -> np.ndarray:
    values = np.asarray(values, dtype=np.float64)
    output = np.empty_like(values)
    positive = values >= 0
    output[positive] = 1 / (1 + np.exp(-values[positive]))
    exponential = np.exp(values[~positive])
    output[~positive] = exponential / (1 + exponential)
    return output


def logit(values: np.ndarray) -> np.ndarray:
    clipped = np.clip(values, 1e-7, 1 - 1e-7)
    return np.log(clipped / (1 - clipped))


def sha_rank(label: int, generator: str, row_index: int) -> str:
    return hashlib.sha256(f"6508:{label}:{generator}:{row_index}".encode()).hexdigest()


def folds_for_rows(labels, generators, row_indices) -> dict[int, int]:
    unique = {}
    for label, generator, row_index in zip(labels, generators, row_indices):
        unique.setdefault(int(row_index), (int(label), str(generator)))
    strata: dict[str, list[int]] = {}
    for row_index, (label, generator) in unique.items():
        stratum = f"ai:{generator}" if label else "real"
        strata.setdefault(stratum, []).append(row_index)
    assignments = {}
    for stratum, members in sorted(strata.items()):
        members.sort(key=lambda row: sha_rank(unique[row][0], unique[row][1], row))
        for position, row_index in enumerate(members):
            assignments[row_index] = position % 5
    return assignments


def cell_weights(labels: np.ndarray, deliveries: np.ndarray) -> np.ndarray:
    weights = np.empty(len(labels), dtype=np.float64)
    for delivery in range(3):
        for label in (0, 1):
            mask = (deliveries == delivery) & (labels == label)
            count = int(mask.sum())
            if count == 0:
                raise RuntimeError(f"empty training cell delivery={delivery} label={label}")
            weights[mask] = 1.0 / count
    return weights / weights.mean()


def make_model(name: str):
    if name == "linear":
        return LogisticRegression(
            C=1.0, max_iter=2000, solver="lbfgs", random_state=6508
        )
    if name == "mlp16":
        return MLPClassifier(
            hidden_layer_sizes=(16,),
            activation="relu",
            solver="adam",
            alpha=0.001,
            batch_size=128,
            learning_rate_init=0.001,
            max_iter=250,
            shuffle=True,
            random_state=6508,
            tol=1e-5,
            early_stopping=False,
        )
    raise RuntimeError(name)


def recalls(labels, decisions, deliveries, delivery):
    mask = deliveries == delivery
    ai = mask & (labels == 1)
    real = mask & (labels == 0)
    ai_recall = float(decisions[ai].mean())
    real_recall = float((~decisions[real]).mean())
    return ai_recall, real_recall, (ai_recall + real_recall) / 2


def choose_cutoff(labels, deliveries, baseline_decisions, rescue_probabilities):
    baseline_real = {
        delivery: recalls(labels, baseline_decisions, deliveries, delivery)[1]
        for delivery in range(3)
    }
    candidates = np.unique(np.concatenate([rescue_probabilities, np.asarray([1.0])]))
    best = None
    for cutoff in candidates:
        decisions = baseline_decisions | (rescue_probabilities >= cutoff)
        view_metrics = [recalls(labels, decisions, deliveries, delivery) for delivery in range(3)]
        if any(real < 0.90 for _, real, _ in view_metrics):
            continue
        if any(
            real < baseline_real[delivery] - 0.03
            for delivery, (_, real, _) in enumerate(view_metrics)
        ):
            continue
        worst = min(balanced for _, _, balanced in view_metrics)
        mean = float(np.mean([balanced for _, _, balanced in view_metrics]))
        key = (worst, float(cutoff), mean)
        if best is None or key > best[0]:
            best = (key, float(cutoff))
    if best is None:
        raise RuntimeError("no rescue cutoff satisfies the frozen real-recall constraints")
    return best[1]


def candidate_scores(baseline_logits, rescue_probabilities, cutoff):
    shifted = logit(rescue_probabilities) + ANCHOR - float(logit(np.asarray(cutoff)))
    return sigmoid(np.maximum(baseline_logits, shifted))


def report_metrics(labels, deliveries, scores, generators):
    decisions = scores >= THRESHOLD
    report = {}
    for delivery, name in enumerate(DELIVERY_NAMES):
        ai, real, balanced = recalls(labels, decisions, deliveries, delivery)
        generator_recall = {}
        for generator in sorted(set(generators[labels == 1])):
            mask = (deliveries == delivery) & (labels == 1) & (generators == generator)
            generator_recall[str(generator)] = {
                "n": int(mask.sum()), "recall": float(decisions[mask].mean())
            }
        report[name] = {
            "aiRecall": ai,
            "realRecall": real,
            "balancedAccuracy": balanced,
            "generatorRecall": generator_recall,
        }
    return report


def bootstrap_delta(labels, deliveries, baseline_scores, candidate, delivery, repetitions=5000):
    mask = deliveries == delivery
    ai = np.flatnonzero(mask & (labels == 1))
    real = np.flatnonzero(mask & (labels == 0))
    rng = np.random.default_rng(6508 + delivery)
    values = np.empty(repetitions, dtype=np.float64)
    for index in range(repetitions):
        chosen = np.concatenate(
            [rng.choice(ai, len(ai), replace=True), rng.choice(real, len(real), replace=True)]
        )
        base_decision = baseline_scores[chosen] >= THRESHOLD
        candidate_decision = candidate[chosen] >= THRESHOLD
        base = recalls(labels[chosen], base_decision, deliveries[chosen], delivery)[2]
        new = recalls(labels[chosen], candidate_decision, deliveries[chosen], delivery)[2]
        values[index] = new - base
    return [float(value) for value in np.quantile(values, [0.025, 0.975])]


def fit_architecture(name, features, baseline_logits, labels, deliveries, rows, generators, folds):
    oof_probabilities = np.full(len(labels), np.nan, dtype=np.float64)
    fold_cutoffs = []
    for fold in range(5):
        train = np.asarray([folds[int(row)] != fold for row in rows])
        held_out = ~train
        baseline_negative = sigmoid(baseline_logits) < THRESHOLD
        pool = train & baseline_negative
        scaler = StandardScaler().fit(features[pool])
        model = make_model(name)
        weights = cell_weights(labels[pool], deliveries[pool])
        model.fit(scaler.transform(features[pool]), labels[pool], sample_weight=weights)
        training_probabilities = model.predict_proba(scaler.transform(features[train]))[:, 1]
        cutoff = choose_cutoff(
            labels[train],
            deliveries[train],
            sigmoid(baseline_logits[train]) >= THRESHOLD,
            training_probabilities,
        )
        oof_probabilities[held_out] = model.predict_proba(
            scaler.transform(features[held_out])
        )[:, 1]
        fold_cutoffs.append(cutoff)
    if not np.isfinite(oof_probabilities).all():
        raise RuntimeError(f"{name} produced incomplete OOF probabilities")

    candidate = np.empty(len(labels), dtype=np.float64)
    for fold in range(5):
        mask = np.asarray([folds[int(row)] == fold for row in rows])
        candidate[mask] = candidate_scores(
            baseline_logits[mask], oof_probabilities[mask], fold_cutoffs[fold]
        )
    baseline_scores = sigmoid(baseline_logits)
    baseline_report = report_metrics(labels, deliveries, baseline_scores, generators)
    candidate_report = report_metrics(labels, deliveries, candidate, generators)
    deltas = {
        delivery: candidate_report[delivery]["balancedAccuracy"]
        - baseline_report[delivery]["balancedAccuracy"]
        for delivery in DELIVERY_NAMES
    }
    intervals = {
        name: bootstrap_delta(
            labels, deliveries, baseline_scores, candidate, delivery
        )
        for delivery, name in enumerate(DELIVERY_NAMES)
    }
    return {
        "architecture": name,
        "foldCutoffs": fold_cutoffs,
        "baseline": baseline_report,
        "candidate": candidate_report,
        "balancedAccuracyDelta": deltas,
        "pairedBootstrapDelta95": intervals,
        "worstBalancedAccuracy": min(
            candidate_report[delivery]["balancedAccuracy"] for delivery in DELIVERY_NAMES
        ),
    }


def serialize_final(name, scaler, model, cutoff):
    payload = {
        "version": 1,
        "experiment": "E8",
        "architecture": name,
        "featureWidth": 1153,
        "cutoff": float(cutoff),
        "displayThreshold": THRESHOLD,
        "mean": scaler.mean_.tolist(),
        "scale": scaler.scale_.tolist(),
        "layers": [],
    }
    if name == "linear":
        layers = [(model.coef_.T, model.intercept_)]
    else:
        layers = zip(model.coefs_, model.intercepts_)
    for weights, bias in layers:
        payload["layers"].append({"weights": weights.tolist(), "bias": bias.tolist()})
    return payload


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--cache", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--head", type=Path, required=True)
    arguments = parser.parse_args()

    cache = np.load(arguments.cache)
    features = cache["features"].astype(np.float64)
    baseline_logits = cache["baseline_logits"].astype(np.float64)
    labels = cache["labels"].astype(np.int64)
    deliveries = cache["deliveries"].astype(np.int64)
    rows = cache["row_indices"].astype(np.int64)
    generators = cache["generators"].astype(str)
    if features.shape != (len(labels), 1153):
        raise RuntimeError(f"unexpected feature shape: {features.shape}")
    if not np.isfinite(features).all() or not np.isfinite(baseline_logits).all():
        raise RuntimeError("cache contains non-finite values")

    fold_map = folds_for_rows(labels, generators, rows)
    fold_counts = {
        str(fold): len({int(row) for row in rows if fold_map[int(row)] == fold})
        for fold in range(5)
    }
    results = {
        name: fit_architecture(
            name,
            features,
            baseline_logits,
            labels,
            deliveries,
            rows,
            generators,
            fold_map,
        )
        for name in ("linear", "mlp16")
    }
    linear_worst = results["linear"]["worstBalancedAccuracy"]
    mlp_worst = results["mlp16"]["worstBalancedAccuracy"]
    mlp_no_material_view_loss = all(
        results["mlp16"]["candidate"][delivery]["balancedAccuracy"]
        >= results["linear"]["candidate"][delivery]["balancedAccuracy"] - 0.002
        for delivery in DELIVERY_NAMES
    )
    selected = "mlp16" if mlp_worst >= linear_worst + 0.005 and mlp_no_material_view_loss else "linear"
    chosen = results[selected]
    baseline = chosen["baseline"]
    candidate = chosen["candidate"]
    gates = {
        "allViewsAtLeast0.75": all(candidate[d]["balancedAccuracy"] >= 0.75 for d in DELIVERY_NAMES),
        "worstViewGainAtLeast0.03": min(chosen["balancedAccuracyDelta"].values()) >= 0.03,
        "realRecallAtLeast0.90": all(candidate[d]["realRecall"] >= 0.90 for d in DELIVERY_NAMES),
        "realRecallLossAtMost0.03": all(
            candidate[d]["realRecall"] >= baseline[d]["realRecall"] - 0.03 for d in DELIVERY_NAMES
        ),
        "aiRecallNeverRegresses": all(candidate[d]["aiRecall"] >= baseline[d]["aiRecall"] for d in DELIVERY_NAMES),
        "generatorRecallNeverRegresses": all(
            candidate[d]["generatorRecall"][g]["recall"]
            >= baseline[d]["generatorRecall"][g]["recall"]
            for d in DELIVERY_NAMES
            for g in baseline[d]["generatorRecall"]
        ),
        "webHardBootstrapLowerAboveZero": all(
            chosen["pairedBootstrapDelta95"][d][0] > 0 for d in ("web", "hard")
        ),
    }

    baseline_negative = sigmoid(baseline_logits) < THRESHOLD
    scaler = StandardScaler().fit(features[baseline_negative])
    final_model = make_model(selected)
    weights = cell_weights(labels[baseline_negative], deliveries[baseline_negative])
    final_model.fit(
        scaler.transform(features[baseline_negative]),
        labels[baseline_negative],
        sample_weight=weights,
    )
    final_probabilities = final_model.predict_proba(scaler.transform(features))[:, 1]
    final_cutoff = choose_cutoff(
        labels,
        deliveries,
        sigmoid(baseline_logits) >= THRESHOLD,
        final_probabilities,
    )

    report = {
        "experiment": "E8",
        "cache": str(arguments.cache),
        "cacheSha256": hashlib.sha256(arguments.cache.read_bytes()).hexdigest(),
        "examples": len(labels),
        "uniqueRows": len(set(rows)),
        "foldCounts": fold_counts,
        "architectures": results,
        "selection": {
            "selected": selected,
            "mlpWorstGainOverLinear": mlp_worst - linear_worst,
            "mlpNoMaterialViewLoss": mlp_no_material_view_loss,
        },
        "gate": gates,
        "passed": all(gates.values()),
        "finalCutoff": final_cutoff,
    }
    arguments.output.parent.mkdir(parents=True, exist_ok=True)
    arguments.output.write_text(json.dumps(report, indent=2) + "\n")
    arguments.head.parent.mkdir(parents=True, exist_ok=True)
    arguments.head.write_text(
        json.dumps(serialize_final(selected, scaler, final_model, final_cutoff), separators=(",", ":"))
        + "\n"
    )
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
