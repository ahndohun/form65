"""Evaluate the frozen X-AIGD Chrome reports against preregistered gates."""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import numpy as np


DELIVERIES = ("clean", "web", "hard")
MACRO_GATES = {"clean": 0.90, "web": 0.80, "hard": 0.75}
WORST_GATES = {"clean": 0.75, "web": 0.60, "hard": 0.55}
THRESHOLD = 0.65


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    for kind in ("baseline", "candidate"):
        for delivery in DELIVERIES:
            parser.add_argument(f"--{kind}-{delivery}", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    return parser.parse_args()


def wilson(successes: int, total: int, z: float = 1.959963984540054) -> list[float]:
    proportion = successes / total
    denominator = 1 + z * z / total
    center = (proportion + z * z / (2 * total)) / denominator
    radius = (
        z
        * math.sqrt(
            proportion * (1 - proportion) / total + z * z / (4 * total * total)
        )
        / denominator
    )
    return [center - radius, center + radius]


def summarize_rows(rows: list[dict]) -> dict:
    decisions = np.asarray([row["score"] >= THRESHOLD for row in rows], dtype=bool)
    per_generator = {}
    for generator in sorted({row["generator"] for row in rows}):
        positions = [index for index, row in enumerate(rows) if row["generator"] == generator]
        successes = int(decisions[positions].sum())
        per_generator[generator] = {
            "images": len(positions),
            "aiRecall": successes / len(positions),
            "wilson95": wilson(successes, len(positions)),
        }
    recalls = [row["aiRecall"] for row in per_generator.values()]
    successes = int(decisions.sum())
    return {
        "images": len(rows),
        "aggregateAiRecall": successes / len(rows),
        "aggregateWilson95": wilson(successes, len(rows)),
        "generatorMacroAiRecall": float(np.mean(recalls)),
        "worstGeneratorAiRecall": min(recalls),
        "perGenerator": per_generator,
    }


def paired_cluster_bootstrap(
    baseline_rows: list[dict], candidate_rows: list[dict], iterations: int = 20_000
) -> dict:
    uids = sorted({row["uid"] for row in baseline_rows})
    baseline_by_uid = {
        uid: np.asarray(
            [row["score"] >= THRESHOLD for row in baseline_rows if row["uid"] == uid],
            dtype=np.float64,
        )
        for uid in uids
    }
    candidate_by_uid = {
        uid: np.asarray(
            [row["score"] >= THRESHOLD for row in candidate_rows if row["uid"] == uid],
            dtype=np.float64,
        )
        for uid in uids
    }
    cluster_deltas = np.asarray(
        [candidate_by_uid[uid].mean() - baseline_by_uid[uid].mean() for uid in uids]
    )
    rng = np.random.default_rng(0xF065)
    samples = rng.choice(cluster_deltas, size=(iterations, len(uids)), replace=True).mean(
        axis=1
    )
    return {
        "unit": "uid",
        "clusters": len(uids),
        "iterations": iterations,
        "seed": "0xF065",
        "meanRecallDelta": float(cluster_deltas.mean()),
        "percentile95": [
            float(np.quantile(samples, 0.025)),
            float(np.quantile(samples, 0.975)),
        ],
    }


def main() -> None:
    arguments = parse_args()
    reports = {
        kind: {
            delivery: json.loads(
                getattr(arguments, f"{kind}_{delivery}").read_text()
            )
            for delivery in DELIVERIES
        }
        for kind in ("baseline", "candidate")
    }
    identities = {
        report["selectionIdentitySha256"]
        for by_delivery in reports.values()
        for report in by_delivery.values()
    }
    if len(identities) != 1:
        raise RuntimeError(f"selection identity mismatch: {sorted(identities)}")

    results = {}
    gate_checks = {}
    for delivery in DELIVERIES:
        baseline = reports["baseline"][delivery]
        candidate = reports["candidate"][delivery]
        for kind, report in (("baseline", baseline), ("candidate", candidate)):
            completeness = (
                report.get("kind") == kind
                and report.get("delivery") == delivery
                and report.get("offlineBeforeInference") is True
                and report.get("images") == 1170
                and report.get("generators") == 13
                and report.get("uidClusters") == 570
                and report.get("errors") == 0
                and report.get("backend") == ["webgpu"]
                and len(report.get("rows", [])) == 1170
                and all(NumberLike(row.get("score")) for row in report["rows"])
            )
            gate_checks[f"{kind}_{delivery}_complete"] = completeness

        baseline_rows = sorted(baseline["rows"], key=lambda row: row["rowIndex"])
        candidate_rows = sorted(candidate["rows"], key=lambda row: row["rowIndex"])
        paired = all(
            (
                left["rowIndex"],
                left["generator"],
                left["uid"],
                left["sourceSha256"],
            )
            == (
                right["rowIndex"],
                right["generator"],
                right["uid"],
                right["sourceSha256"],
            )
            for left, right in zip(baseline_rows, candidate_rows, strict=True)
        )
        if not paired:
            raise RuntimeError(f"baseline/candidate identity mismatch for {delivery}")
        baseline_summary = summarize_rows(baseline_rows)
        candidate_summary = summarize_rows(candidate_rows)
        deltas = np.asarray(
            [right["score"] - left["score"] for left, right in zip(baseline_rows, candidate_rows)]
        )
        decision_regressions = sum(
            left["score"] >= THRESHOLD and right["score"] < THRESHOLD
            for left, right in zip(baseline_rows, candidate_rows)
        )
        latency = candidate["warmLatencyMs"]
        results[delivery] = {
            "baseline": baseline_summary,
            "candidate": candidate_summary,
            "candidateMinusBaseline": {
                "aggregateAiRecall": (
                    candidate_summary["aggregateAiRecall"]
                    - baseline_summary["aggregateAiRecall"]
                ),
                "generatorMacroAiRecall": (
                    candidate_summary["generatorMacroAiRecall"]
                    - baseline_summary["generatorMacroAiRecall"]
                ),
                "minimumScoreDelta": float(deltas.min()),
                "decisionRegressions": decision_regressions,
                "uidClusterBootstrap": paired_cluster_bootstrap(
                    baseline_rows, candidate_rows
                ),
            },
            "candidateWarmLatencyMs": latency,
        }
        gate_checks[f"candidate_{delivery}_macro"] = (
            candidate_summary["generatorMacroAiRecall"] >= MACRO_GATES[delivery]
        )
        gate_checks[f"candidate_{delivery}_worst"] = (
            candidate_summary["worstGeneratorAiRecall"] >= WORST_GATES[delivery]
        )
        gate_checks[f"candidate_{delivery}_promotion"] = (
            decision_regressions == 0 and float(deltas.min()) >= -1e-6
        )
        gate_checks[f"candidate_{delivery}_latency"] = (
            latency["median"] <= 80 and latency["p95"] <= 100
        )

    clean_macro = results["clean"]["candidate"]["generatorMacroAiRecall"]
    hard_macro = results["hard"]["candidate"]["generatorMacroAiRecall"]
    gate_checks["candidate_clean_to_hard_loss"] = clean_macro - hard_macro <= 0.20
    report = {
        "experiment": "FORM65-X-AIGD-modern-generator-audit",
        "selectionIdentitySha256": next(iter(identities)),
        "threshold": THRESHOLD,
        "preregisteredGates": {
            "generatorMacroAiRecall": MACRO_GATES,
            "worstGeneratorAiRecall": WORST_GATES,
            "maximumCleanToHardMacroLoss": 0.20,
            "minimumPairedScoreDelta": -1e-6,
            "maximumDecisionRegressions": 0,
            "maximumWarmMedianMs": 80,
            "maximumWarmP95Ms": 100,
        },
        "results": results,
        "gateChecks": gate_checks,
        "passed": all(gate_checks.values()),
    }
    arguments.output.parent.mkdir(parents=True, exist_ok=True)
    arguments.output.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    print(json.dumps(report, indent=2, sort_keys=True))
    if not report["passed"]:
        raise SystemExit(1)


def NumberLike(value: object) -> bool:
    return isinstance(value, (int, float)) and math.isfinite(float(value))


if __name__ == "__main__":
    main()
