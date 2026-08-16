"""Recompute the locked E8 Chrome-native external R2 gates."""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
VIEWS = ("clean", "web", "hard")
DATASETS = {
    "clean": Path("/private/tmp/form65-promotion-stability/external"),
    "web": Path("/private/tmp/form65-e8-chrome-external/web"),
    "hard": Path("/private/tmp/form65-e8-chrome-external/hard"),
}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def percentile(values: list[float], fraction: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, math.ceil(fraction * len(ordered)) - 1)]


def main() -> None:
    materialization = json.loads((HERE / "chrome-external-materialization.json").read_text())
    prepared = json.loads((HERE / "chrome-prepare-result.json").read_text())
    materialized_by_view_file = {
        (row["delivery"], row["file"]): row for row in materialization["materialized"]
    }
    current_hashes_match = True
    for row in materialization["materialized"]:
        path = DATASETS[row["delivery"]] / row["file"]
        current_hashes_match = current_hashes_match and path.is_file() and sha256(path) == row["sha256"]

    views = {}
    all_rows_valid = True
    all_identity_match = current_hashes_match
    all_non_decreasing = True
    ai_never_regresses = True
    gains_pass = True
    latency_pass = True
    gain_floor = {"clean": 0.03, "web": 0.08, "hard": 0.08}
    full_candidate_by_file = {}
    for view in VIEWS:
        baseline = json.loads((HERE / f"chrome-external-r2-baseline-{view}.json").read_text())
        candidate = json.loads((HERE / f"chrome-external-r2-candidate-{view}.json").read_text())
        baseline_by_file = {row["file"]: row for row in baseline["rows"]}
        candidate_by_file = {row["file"]: row for row in candidate["rows"]}
        identities_match = (
            len(baseline_by_file) == 1750
            and baseline_by_file.keys() == candidate_by_file.keys()
            and all(
                baseline_by_file[file]["label"] == candidate_by_file[file]["label"]
                and (view, file) in materialized_by_view_file
                and materialized_by_view_file[(view, file)]["label"]
                == candidate_by_file[file]["label"]
                for file in baseline_by_file
            )
        )
        valid = all(
            math.isfinite(row["score"]) and row["backend"] == "webgpu"
            for row in [*baseline["rows"], *candidate["rows"]]
        )
        deltas = [
            candidate_by_file[file]["score"] - baseline_by_file[file]["score"]
            for file in baseline_by_file
        ]
        decreases = sum(delta < -1e-7 for delta in deltas)
        increases = sum(delta > 1e-7 for delta in deltas)
        warm = [float(row["ms"]) for row in candidate["rows"][1:]]
        latency = {
            "first": candidate["rows"][0]["ms"],
            "warmCount": len(warm),
            "warmMedian": percentile(warm, 0.5),
            "warmP95": percentile(warm, 0.95),
            "warmP99": percentile(warm, 0.99),
            "warmMax": max(warm),
            "warmMean": sum(warm) / len(warm),
        }
        baseline_metrics = baseline["metrics"]
        candidate_metrics = candidate["metrics"]
        gain = candidate_metrics["balancedAccuracy"] - baseline_metrics["balancedAccuracy"]
        view_ai_non_regressive = (
            candidate_metrics["fakeRecall"] >= baseline_metrics["fakeRecall"]
        )
        view_latency_pass = latency["warmMedian"] <= 80 and latency["warmP95"] <= 100
        view_gain_pass = gain >= gain_floor[view]
        views[view] = {
            "baseline": baseline_metrics,
            "candidate": candidate_metrics,
            "balancedAccuracyGain": gain,
            "requiredGain": gain_floor[view],
            "cpuDecisionParityDiagnostic": candidate["decisionParity"],
            "pairedScore": {
                "minimumDelta": min(deltas),
                "decreasesBelowMinus1e_7": decreases,
                "increasesAbove1e_7": increases,
                "unchangedWithin1e_7": len(deltas) - decreases - increases,
            },
            "latencyMs": latency,
            "rawSha256": {
                "baseline": sha256(HERE / f"chrome-external-r2-baseline-{view}.json"),
                "candidate": sha256(HERE / f"chrome-external-r2-candidate-{view}.json"),
            },
        }
        all_rows_valid = all_rows_valid and valid
        all_identity_match = all_identity_match and identities_match
        all_non_decreasing = all_non_decreasing and decreases == 0
        ai_never_regresses = ai_never_regresses and view_ai_non_regressive
        gains_pass = gains_pass and view_gain_pass
        latency_pass = latency_pass and view_latency_pass
        if view == "clean":
            full_candidate_by_file = candidate_by_file

    smoke = json.loads((HERE / "chrome-external-r2-candidate-smoke.json").read_text())
    smoke_pass = (
        len(smoke["rows"]) == 2
        and all(
            math.isfinite(row["score"])
            and row["backend"] == "webgpu"
            and (row["score"] >= 0.65)
            == (full_candidate_by_file[row["file"]]["score"] >= 0.65)
            for row in smoke["rows"]
        )
    )
    candidate_absolute_pass = all(
        view["candidate"]["balancedAccuracy"] >= 0.80
        and view["candidate"]["realRecall"] >= 0.90
        for view in views.values()
    )
    gates = {
        "candidateShaFrozen": prepared["candidateSha256"]
        == "36e9799c412b8145c320401f56484154a77157f3177fccf0ffadab632d2357e1",
        "runtimeSourceHashesFrozen": sha256(ROOT / "extension" / "src" / "content.js")
        == "cc7f2b11fb73f1dcb2869ae8cbdef356767b4a8d9003ac2a06ab8339d8240a76"
        and sha256(ROOT / "extension" / "src" / "offscreen.js")
        == "a52f96a88670cb6c7c80049e674187e097cd4f28935e1792899ba6197954cf02",
        "all10500FiniteWebgpu": all_rows_valid,
        "identityLabelsAndBytesMatch": all_identity_match,
        "candidateAllViewsBaAtLeast0_80AndRealAtLeast0_90": candidate_absolute_pass,
        "candidateAiRecallNeverRegresses": ai_never_regresses,
        "candidateScoresNeverDecreaseBelowMinus1e_7": all_non_decreasing,
        "candidateGainMeets3ppClean8ppWebHard": gains_pass,
        "candidateWarmMedianAndP95WithinGate": latency_pass,
        "freshSmokeDecisionStable": smoke_pass,
    }
    report = {
        "experiment": "E8-Chrome-external-R2",
        "role": "frozen deployment-backend held-out validation",
        "chromeVersion": "151.0.7922.138",
        "candidateSha256": prepared["candidateSha256"],
        "materializedIdentitySha256": materialization["materializedIdentitySha256"],
        "threshold": 0.65,
        "result": "pass" if all(gates.values()) else "fail",
        "gates": gates,
        "views": views,
        "smoke": {
            "rows": len(smoke["rows"]),
            "decisionParityWithFullCleanRun": smoke_pass,
            "rawSha256": sha256(HERE / "chrome-external-r2-candidate-smoke.json"),
        },
        "interpretationBoundary": (
            "This proves the frozen E8 deployment path on an exact-hash-disjoint held-out "
            "Tiny-GenImage shard. Development and validation belong to the same corpus, so this "
            "does not prove source-family independence, modern-generator coverage, or difficult "
            "real-photo coverage."
        ),
    }
    (HERE / "chrome-external-r2-result.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
