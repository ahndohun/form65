"""Summarize the locked E8 packaged-Chrome gate from raw reports."""

from __future__ import annotations

import json
import math
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent


def percentile(values: list[float], fraction: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, math.ceil(fraction * len(ordered)) - 1)]


def main() -> None:
    prepared = json.loads((HERE / "chrome-prepare-result.json").read_text())
    reference = json.loads((HERE / "chrome-python-reference.json").read_text())
    chrome = json.loads((HERE / "chrome-webgpu-parity.json").read_text())
    e2e = json.loads((HERE / "chrome-candidate-e2e.json").read_text())
    ordinary = json.loads((HERE / "chrome-candidate-ordinary.json").read_text())
    baseline = json.loads(
        (ROOT / "experiments" / "wasm-fallback" / "soak-result.json").read_text()
    )

    reference_by_file = {row["file"]: row for row in reference["rows"]}
    parity_rows = []
    for row in chrome["rows"]:
        expected = reference_by_file[row["file"]]
        parity_rows.append(
            {
                "file": row["file"],
                "label": row["label"],
                "pythonScore": expected["score"],
                "chromeScore": row["score"],
                "absoluteDelta": abs(expected["score"] - row["score"]),
                "pythonDecision": expected["decision"],
                "chromeDecision": row["score"] >= 0.65,
                "decisionMatch": expected["decision"] == (row["score"] >= 0.65),
                "ms": row["ms"],
            }
        )
    warm = [float(row["ms"]) for row in chrome["rows"][1:]]
    deltas = [row["absoluteDelta"] for row in parity_rows]

    baseline_by_name = {row["name"]: row for row in baseline["webgpu"]["rows"]}
    paired_rows = []
    for row in chrome["rows"]:
        name = row["file"].split("/", 1)[1]
        prior = baseline_by_name[name]
        paired_rows.append(
            {
                "name": name,
                "baselineWebgpuScore": prior["score"],
                "candidateWebgpuScore": row["score"],
                "delta": row["score"] - prior["score"],
                "baselineDecision": prior["decision"],
                "candidateDecision": row["score"] >= 0.65,
            }
        )

    e2e_pass = (
        e2e["offlineBeforeInference"]
        and e2e["pageServerClosedBeforeInference"]
        and not e2e["diagnostics"]
        and all(
            math.isfinite(row["score"])
            and row["backend"] == "webgpu"
            and ((row["score"] >= 0.65) == (row["filter"] != "none"))
            for row in e2e["results"]
        )
        and e2e["reveal"]["revealed"] == "none"
        and e2e["reveal"]["restored"] == e2e["reveal"]["before"]
    )
    ordinary_pass = (
        ordinary["initialModelSetupCompleted"]
        and ordinary["serverClosedBeforeAdditionalInference"]
        and ordinary["browserOfflineBeforeAdditionalInference"]
        and ordinary["imageRequestsAfterOffline"]
        == ordinary["imageRequestsBeforeOffline"]
        and not ordinary["diagnostics"]
        and all(
            math.isfinite(row["score"]) and row["backend"] == "webgpu"
            for row in ordinary["results"]
        )
        and ordinary["frameResult"]["backend"] == "webgpu"
        and ordinary["frameResult"]["badges"] == 1
        and ordinary["reveal"]["revealed"] == "none"
        and ordinary["reveal"]["restored"] == ordinary["reveal"]["before"]
    )

    gates = {
        "candidateShaFrozen": prepared["candidateSha256"]
        == "36e9799c412b8145c320401f56484154a77157f3177fccf0ffadab632d2357e1",
        "all26FiniteWebgpu": len(chrome["rows"]) == 26
        and all(
            math.isfinite(row["score"]) and row["backend"] == "webgpu"
            for row in chrome["rows"]
        ),
        "decisionParity26Of26": all(row["decisionMatch"] for row in parity_rows),
        "balancedAccuracyDropAtMost0_5pp": chrome["referenceMetrics"][
            "balancedAccuracyDelta"
        ]
        >= -0.005,
        "scoreDeltaP95AtMost0_05": percentile(deltas, 0.95) <= 0.05,
        "scoreDeltaMaxAtMost0_10": max(deltas) <= 0.10,
        "warmMedianAtMost80ms": percentile(warm, 0.5) <= 80,
        "warmP95AtMost100ms": percentile(warm, 0.95) <= 100,
        "offlineE2E": e2e_pass,
        "ordinaryPage": ordinary_pass,
    }
    mismatches = [row for row in parity_rows if not row["decisionMatch"]]
    report = {
        "experiment": "E8-packaged-Chrome",
        "chromeVersion": "151.0.7922.138",
        "candidateSha256": prepared["candidateSha256"],
        "threshold": 0.65,
        "result": "pass" if all(gates.values()) else "fail",
        "gates": gates,
        "parity": {
            "rows": len(parity_rows),
            "decisionMatches": len(parity_rows) - len(mismatches),
            "decisionParity": (len(parity_rows) - len(mismatches)) / len(parity_rows),
            "scoreDelta": {
                "median": percentile(deltas, 0.5),
                "p95": percentile(deltas, 0.95),
                "max": max(deltas),
            },
            "mismatches": mismatches,
        },
        "latencyMs": {
            "first": chrome["rows"][0]["ms"],
            "warmCount": len(warm),
            "warmMedian": percentile(warm, 0.5),
            "warmP95": percentile(warm, 0.95),
            "warmP99": percentile(warm, 0.99),
            "warmMax": max(warm),
            "warmMean": sum(warm) / len(warm),
        },
        "metrics": chrome["metrics"],
        "referenceMetrics": chrome["referenceMetrics"],
        "diagnosticPriorBaselineWebgpuPair": {
            "sourceReport": "experiments/wasm-fallback/soak-result.json",
            "note": "Diagnostic only: prior baseline WebGPU report on the same 26 assets, not a new accuracy-selection gate.",
            "allCandidateScoresNonDecreasing": all(row["delta"] >= 0 for row in paired_rows),
            "exactlyUnchanged": sum(row["delta"] == 0 for row in paired_rows),
            "increased": sum(row["delta"] > 0 for row in paired_rows),
            "decisionChanges": sum(
                row["baselineDecision"] != row["candidateDecision"] for row in paired_rows
            ),
            "pythonChromeMismatchWasBaselineUnchanged": bool(mismatches)
            and all(
                next(
                    row for row in paired_rows if row["name"] == mismatch["file"].split("/", 1)[1]
                )["delta"]
                == 0
                for mismatch in mismatches
            ),
        },
        "artifacts": {
            "pythonReference": "chrome-python-reference.json",
            "chromeParity": "chrome-webgpu-parity.json",
            "offlineE2E": "chrome-candidate-e2e.json",
            "ordinaryPage": "chrome-candidate-ordinary.json",
        },
    }
    (HERE / "chrome-gate-result.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
