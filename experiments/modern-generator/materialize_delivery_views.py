"""Create the preregistered web and hard delivery views for X-AIGD."""

from __future__ import annotations

import argparse
import hashlib
import io
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import PIL
from PIL import Image


RECIPES = {"web": (768, 60), "hard": (512, 40)}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--clean-report", type=Path, required=True)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--workers", type=int, default=4)
    return parser.parse_args()


def sha256_bytes(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def transform(source: Path, destination: Path, target: int, quality: int) -> dict:
    with Image.open(source) as opened:
        image = opened.convert("RGB")
    longest = max(image.size)
    if longest > target:
        scale = target / longest
        image = image.resize(
            (max(1, round(image.width * scale)), max(1, round(image.height * scale))),
            Image.Resampling.BILINEAR,
        )
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", quality=quality)
    encoded = buffer.getvalue()
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_suffix(destination.suffix + ".tmp")
    temporary.write_bytes(encoded)
    temporary.replace(destination)
    return {
        "bytes": len(encoded),
        "sha256": sha256_bytes(encoded),
        "pixelSha256": sha256_bytes(image.tobytes()),
        "width": image.width,
        "height": image.height,
    }


def identity(records: list[dict]) -> str:
    digest = hashlib.sha256()
    for row in records:
        digest.update(
            (
                f"{row['delivery']}\0{row['rowIndex']}\0{row['sha256']}\0"
                f"{row['pixelSha256']}\0{row['localPath']}\n"
            ).encode()
        )
    return digest.hexdigest()


def main() -> None:
    arguments = parse_args()
    if not 1 <= arguments.workers <= 8:
        raise RuntimeError("workers must be between 1 and 8")
    clean = json.loads(arguments.clean_report.read_text())
    if clean.get("images") != 1170 or len(clean.get("records", [])) != 1170:
        raise RuntimeError("clean materialization is incomplete")
    records = []
    for delivery, (target, quality) in RECIPES.items():
        jobs = []
        with ThreadPoolExecutor(max_workers=arguments.workers) as executor:
            for row in clean["records"]:
                source = arguments.root / row["localPath"]
                destination = (
                    arguments.root
                    / delivery
                    / "ai"
                    / f"{Path(row['localPath']).stem}.jpg"
                )
                jobs.append(
                    (
                        row,
                        destination,
                        executor.submit(transform, source, destination, target, quality),
                    )
                )
            for row, destination, future in jobs:
                records.append(
                    {
                        "delivery": delivery,
                        "rowIndex": row["rowIndex"],
                        "generator": row["generator"],
                        "uid": row["uid"],
                        "sourceSha256": row["sha256"],
                        "localPath": str(destination.relative_to(arguments.root)),
                        "targetLongestSide": target,
                        "jpegQuality": quality,
                        **future.result(),
                    }
                )
        print(f"{delivery}: {sum(row['delivery'] == delivery for row in records)}/1170")

    records.sort(key=lambda row: (row["delivery"], row["rowIndex"]))
    report = {
        "experiment": clean["experiment"],
        "stage": "delivery materialization complete; no model score read",
        "datasetRevision": clean["datasetRevision"],
        "selectionIdentitySha256": clean["selectionIdentitySha256"],
        "cleanMaterializedIdentitySha256": clean["materializedIdentitySha256"],
        "materializerSha256": sha256_file(Path(__file__)),
        "pillowVersion": PIL.__version__,
        "recipes": {
            delivery: {"targetLongestSide": target, "jpegQuality": quality}
            for delivery, (target, quality) in RECIPES.items()
        },
        "imagesPerDelivery": 1170,
        "images": len(records),
        "materializedIdentitySha256": identity(records),
        "records": records,
    }
    if len(records) != 2340:
        raise RuntimeError(f"incomplete view materialization: {len(records)}/2340")
    arguments.output.parent.mkdir(parents=True, exist_ok=True)
    temporary = arguments.output.with_suffix(arguments.output.suffix + ".tmp")
    temporary.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    temporary.replace(arguments.output)
    print(json.dumps({**report, "records": None}, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
