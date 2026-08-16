"""Embed the frozen E8 linear rescue branch into a FORM/65 graph."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper


FEATURE_NAME = "form65.features"
BASELINE_NAME = "form65.e8_baseline_logit"
THRESHOLD = 0.65
ANCHOR = math.log(THRESHOLD / (1 - THRESHOLD))


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def scalar_logit(value: float) -> float:
    clipped = min(max(value, 1e-7), 1 - 1e-7)
    return math.log(clipped / (1 - clipped))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("head", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--head-only-output", type=Path)
    arguments = parser.parse_args()

    head = json.loads(arguments.head.read_text())
    if head.get("architecture") != "linear" or len(head.get("layers", [])) != 1:
        raise RuntimeError("E8 builder accepts only the selected linear head")
    mean = np.asarray(head["mean"], dtype=np.float64)
    scale = np.asarray(head["scale"], dtype=np.float64)
    weights = np.asarray(head["layers"][0]["weights"], dtype=np.float64)
    bias = np.asarray(head["layers"][0]["bias"], dtype=np.float64)
    if mean.shape != (1153,) or scale.shape != (1153,) or weights.shape != (1153, 1):
        raise RuntimeError(
            f"unexpected E8 shapes: mean={mean.shape}, scale={scale.shape}, weights={weights.shape}"
        )
    if bias.shape != (1,) or np.any(scale <= 0):
        raise RuntimeError("invalid E8 bias or scale")
    folded_weights = (weights / scale[:, None]).astype(np.float32)
    folded_bias = (
        bias
        - (mean / scale) @ weights
        + ANCHOR
        - scalar_logit(float(head["cutoff"]))
    ).astype(np.float32)

    model = onnx.load(arguments.source)
    produced = {name for node in model.graph.node for name in node.output}
    if FEATURE_NAME not in produced:
        raise RuntimeError(f"feature tensor not found: {FEATURE_NAME}")
    renamed = False
    for node in model.graph.node:
        for index, output in enumerate(node.output):
            if output == "logit":
                node.output[index] = BASELINE_NAME
                renamed = True
    if not renamed:
        raise RuntimeError("production logit producer not found")
    model.graph.initializer.extend(
        [
            numpy_helper.from_array(folded_weights, "form65.e8_weight"),
            numpy_helper.from_array(folded_bias, "form65.e8_bias"),
        ]
    )
    model.graph.node.extend(
        [
            helper.make_node(
                "Gemm",
                [FEATURE_NAME, "form65.e8_weight", "form65.e8_bias"],
                ["form65.e8_rescue_logit"],
                name="FORM65/E8Rescue",
            ),
            helper.make_node(
                "Max",
                [BASELINE_NAME, "form65.e8_rescue_logit"],
                ["logit"],
                name="FORM65/E8PromoteOnly",
            ),
        ]
    )
    del model.graph.output[:]
    model.graph.output.append(
        helper.make_tensor_value_info("logit", TensorProto.FLOAT, [None, 1])
    )
    model.metadata_props.add(key="form65.e8", value="baseline-negative-linear-rescue")
    model.metadata_props.add(key="form65.e8_head_sha256", value=sha256(arguments.head))
    model.metadata_props.add(key="form65.e8_cutoff", value=str(head["cutoff"]))
    onnx.checker.check_model(model)
    arguments.output.parent.mkdir(parents=True, exist_ok=True)
    onnx.save(model, arguments.output)
    print(f"wrote {arguments.output} ({arguments.output.stat().st_size} bytes)")
    print(f"sha256 {sha256(arguments.output)}")
    print(f"growth {arguments.output.stat().st_size - arguments.source.stat().st_size} bytes")

    if arguments.head_only_output:
        head_graph = helper.make_graph(
            [
                helper.make_node(
                    "Gemm",
                    ["features", "weight", "bias"],
                    ["rescue_logit"],
                    name="E8/Rescue",
                ),
                helper.make_node(
                    "Max",
                    ["baseline_logit", "rescue_logit"],
                    ["logit"],
                    name="E8/PromoteOnly",
                ),
            ],
            "FORM65-E8-head-only",
            [
                helper.make_tensor_value_info("features", TensorProto.FLOAT, [None, 1153]),
                helper.make_tensor_value_info("baseline_logit", TensorProto.FLOAT, [None, 1]),
            ],
            [helper.make_tensor_value_info("logit", TensorProto.FLOAT, [None, 1])],
            initializer=[
                numpy_helper.from_array(folded_weights, "weight"),
                numpy_helper.from_array(folded_bias, "bias"),
            ],
        )
        head_model = helper.make_model(
            head_graph,
            producer_name="FORM65-E8",
            opset_imports=[helper.make_opsetid("", 17)],
        )
        head_model.ir_version = model.ir_version
        onnx.checker.check_model(head_model)
        arguments.head_only_output.parent.mkdir(parents=True, exist_ok=True)
        onnx.save(head_model, arguments.head_only_output)
        print(
            f"wrote {arguments.head_only_output} "
            f"({arguments.head_only_output.stat().st_size} bytes)"
        )
        print(f"sha256 {sha256(arguments.head_only_output)}")


if __name__ == "__main__":
    main()
