"""Expose the already-computed FORM/65 feature vector for research only."""

from __future__ import annotations

import argparse
import hashlib
from pathlib import Path

import onnx
from onnx import TensorProto, helper


FEATURE_NAME = "form65.features"
FEATURE_WIDTH = 1153


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    arguments = parser.parse_args()

    model = onnx.load(arguments.source)
    produced = {name for node in model.graph.node for name in node.output}
    if FEATURE_NAME not in produced:
        raise RuntimeError(f"feature tensor not found: {FEATURE_NAME}")
    if FEATURE_NAME in {output.name for output in model.graph.output}:
        raise RuntimeError(f"feature tensor is already exposed: {FEATURE_NAME}")
    model.graph.output.append(
        helper.make_tensor_value_info(FEATURE_NAME, TensorProto.FLOAT, [None, FEATURE_WIDTH])
    )
    onnx.checker.check_model(model)
    arguments.output.parent.mkdir(parents=True, exist_ok=True)
    onnx.save(model, arguments.output)
    print(f"wrote {arguments.output} ({arguments.output.stat().st_size} bytes)")
    print(f"sha256 {sha256(arguments.output)}")


if __name__ == "__main__":
    main()
