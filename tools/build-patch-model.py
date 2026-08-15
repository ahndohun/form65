"""Attach the selected FORM/65 token-distribution head to a Sieve ONNX graph."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper


TOKEN_TENSOR = "/m/vit/norm/LayerNormalization_output_0"
WIDTH = 384
FEATURE_WIDTH = 1 + 3 * WIDTH


def scalar(name: str, value: int) -> onnx.TensorProto:
    return numpy_helper.from_array(np.asarray(value, dtype=np.int64), name)


def vector(name: str, values: list[int]) -> onnx.TensorProto:
    return numpy_helper.from_array(np.asarray(values, dtype=np.int64), name)


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("head", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--expose-base", action="store_true")
    parser.add_argument("--expose-patch", action="store_true")
    parser.add_argument(
        "--base-weight",
        type=float,
        default=0.0,
        help="Blend the calibrated Sieve base logit with the patch-head logit.",
    )
    return parser.parse_args()


def main() -> None:
    arguments = parse_args()
    if not 0.0 <= arguments.base_weight <= 1.0:
        raise RuntimeError("--base-weight must be between 0 and 1")
    head = json.loads(arguments.head.read_text())
    if head["featureSet"] != "distribution":
        raise RuntimeError(f"unsupported feature set: {head['featureSet']}")
    weights = np.asarray(head["weights"], dtype=np.float32)
    if weights.size < FEATURE_WIDTH or np.any(weights[FEATURE_WIDTH:] != 0):
        raise RuntimeError("head contains unsupported non-distribution weights")
    promotion_only = "promotionThreshold" in head
    base_bias = float(head.get("baseBias", 0.88))
    decision_threshold = float(head.get("threshold", 0.65))
    if not 0.0 < decision_threshold < 1.0:
        raise RuntimeError("head threshold must be between zero and one")
    anchor = math.log(decision_threshold / (1.0 - decision_threshold))

    model = onnx.load(arguments.source)
    available = {output for node in model.graph.node for output in node.output}
    if TOKEN_TENSOR not in available:
        raise RuntimeError(f"token tensor not found: {TOKEN_TENSOR}")

    renamed = False
    for node in model.graph.node:
        for index, output in enumerate(node.output):
            if output == "logit":
                node.output[index] = "form65.base_logit"
                renamed = True
    if not renamed:
        raise RuntimeError("base logit output not found")

    model.graph.initializer.extend(
        [
            scalar("form65.cls_index", 0),
            vector("form65.patch_start", [1]),
            vector("form65.patch_end", [577]),
            vector("form65.patch_axis", [1]),
            vector("form65.patch_step", [1]),
            vector("form65.unsqueeze_axis", [1]),
            numpy_helper.from_array(np.asarray([1e-6], dtype=np.float32), "form65.epsilon"),
            numpy_helper.from_array(
                weights[:FEATURE_WIDTH].reshape(1, FEATURE_WIDTH), "form65.head_weight"
            ),
            numpy_helper.from_array(
                np.asarray([head["bias"]], dtype=np.float32), "form65.head_bias"
            ),
            numpy_helper.from_array(
                np.asarray([base_bias], dtype=np.float32), "form65.base_bias"
            ),
        ]
    )
    if promotion_only:
        model.graph.initializer.append(
            numpy_helper.from_array(
                np.asarray(
                    [anchor - float(head["promotionThreshold"])], dtype=np.float32
                ),
                "form65.promotion_shift",
            )
        )
    else:
        model.graph.initializer.extend(
            [
                numpy_helper.from_array(
                    np.asarray([arguments.base_weight], dtype=np.float32),
                    "form65.base_weight",
                ),
                numpy_helper.from_array(
                    np.asarray([1.0 - arguments.base_weight], dtype=np.float32),
                    "form65.patch_weight",
                ),
            ]
        )
    model.graph.node.extend(
        [
            helper.make_node(
                "Cast", [TOKEN_TENSOR], ["form65.tokens"], name="FORM65/CastTokens", to=TensorProto.FLOAT
            ),
            helper.make_node(
                "Gather",
                ["form65.tokens", "form65.cls_index"],
                ["form65.cls"],
                name="FORM65/CLS",
                axis=1,
            ),
            helper.make_node(
                "Slice",
                [
                    "form65.tokens",
                    "form65.patch_start",
                    "form65.patch_end",
                    "form65.patch_axis",
                    "form65.patch_step",
                ],
                ["form65.patches"],
                name="FORM65/Patches",
            ),
            helper.make_node(
                "ReduceMean",
                ["form65.patches"],
                ["form65.mean"],
                name="FORM65/Mean",
                axes=[1],
                keepdims=0,
            ),
            helper.make_node(
                "Unsqueeze",
                ["form65.mean", "form65.unsqueeze_axis"],
                ["form65.mean_expanded"],
                name="FORM65/ExpandMean",
            ),
            helper.make_node(
                "Sub",
                ["form65.patches", "form65.mean_expanded"],
                ["form65.centered"],
                name="FORM65/Center",
            ),
            helper.make_node(
                "Mul",
                ["form65.centered", "form65.centered"],
                ["form65.square"],
                name="FORM65/Square",
            ),
            helper.make_node(
                "ReduceMean",
                ["form65.square"],
                ["form65.variance"],
                name="FORM65/Variance",
                axes=[1],
                keepdims=0,
            ),
            helper.make_node(
                "Add",
                ["form65.variance", "form65.epsilon"],
                ["form65.stable_variance"],
                name="FORM65/Stabilize",
            ),
            helper.make_node(
                "Sqrt",
                ["form65.stable_variance"],
                ["form65.std"],
                name="FORM65/Std",
            ),
            helper.make_node(
                "Concat",
                ["form65.base_logit", "form65.cls", "form65.mean", "form65.std"],
                ["form65.features"],
                name="FORM65/Features",
                axis=1,
            ),
            helper.make_node(
                "Gemm",
                ["form65.features", "form65.head_weight", "form65.head_bias"],
                ["form65.patch_logit"],
                name="FORM65/Head",
                transB=1,
            ),
            helper.make_node(
                "Add",
                ["form65.base_logit", "form65.base_bias"],
                ["form65.calibrated_base_logit"],
                name="FORM65/CalibrateBase",
            ),
        ]
    )
    if promotion_only:
        model.graph.node.extend(
            [
                helper.make_node(
                    "Add",
                    ["form65.patch_logit", "form65.promotion_shift"],
                    ["form65.promotion_logit"],
                    name="FORM65/PromotionGate",
                ),
                helper.make_node(
                    "Max",
                    ["form65.calibrated_base_logit", "form65.promotion_logit"],
                    ["logit"],
                    name="FORM65/PromoteOnly",
                ),
            ]
        )
    else:
        model.graph.node.extend(
            [
                helper.make_node(
                    "Mul",
                    ["form65.calibrated_base_logit", "form65.base_weight"],
                    ["form65.weighted_base_logit"],
                    name="FORM65/WeightBase",
                ),
                helper.make_node(
                    "Mul",
                    ["form65.patch_logit", "form65.patch_weight"],
                    ["form65.weighted_patch_logit"],
                    name="FORM65/WeightPatch",
                ),
                helper.make_node(
                    "Add",
                    ["form65.weighted_base_logit", "form65.weighted_patch_logit"],
                    ["logit"],
                    name="FORM65/Fuse",
                ),
            ]
        )
    del model.graph.output[:]
    model.graph.output.append(
        helper.make_tensor_value_info("logit", TensorProto.FLOAT, [None, 1])
    )
    if arguments.expose_base:
        model.graph.output.append(
            helper.make_tensor_value_info(
                "form65.base_logit", TensorProto.FLOAT, [None, 1]
            )
        )
    if arguments.expose_patch:
        model.graph.output.append(
            helper.make_tensor_value_info(
                "form65.patch_logit", TensorProto.FLOAT, [None, 1]
            )
        )
    model.metadata_props.add(key="form65.threshold", value=str(decision_threshold))
    model.metadata_props.add(key="form65.head", value="CLS+patch-mean+patch-std")
    model.metadata_props.add(
        key="form65.mode", value="promotion-only" if promotion_only else "blend"
    )
    if promotion_only:
        model.metadata_props.add(
            key="form65.promotion_threshold",
            value=str(head["promotionThreshold"]),
        )
    else:
        model.metadata_props.add(key="form65.base_weight", value=str(arguments.base_weight))
    onnx.checker.check_model(model)
    arguments.output.parent.mkdir(parents=True, exist_ok=True)
    onnx.save(model, arguments.output)
    print(f"wrote {arguments.output} ({arguments.output.stat().st_size} bytes)")
    print(f"sha256 {sha256(arguments.output)}")


if __name__ == "__main__":
    main()
