"""Freeze a final manifest after content-hash and perceptual-duplicate checks."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.fft import dct


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--eval-root", type=Path, required=True)
    parser.add_argument("--development-manifest", type=Path, action="append", default=[])
    parser.add_argument("--development-dir", type=Path, action="append", default=[])
    parser.add_argument("--final-manifest", type=Path, action="append", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--max-hamming", type=int, default=4)
    return parser.parse_args()


def image_paths(directory: Path):
    extensions = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".tif", ".tiff"}
    return sorted(path for path in directory.rglob("*") if path.suffix.lower() in extensions)


def digest(path: Path) -> str:
    value = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            value.update(chunk)
    return value.hexdigest()


def perceptual_hash(path: Path) -> tuple[int, float]:
    with Image.open(path) as opened:
        width, height = opened.size
        pixels = np.asarray(
            opened.convert("L").resize((32, 32), Image.Resampling.LANCZOS),
            dtype=np.float32,
        )
    frequencies = dct(dct(pixels, axis=0, norm="ortho"), axis=1, norm="ortho")[:8, :8]
    threshold = np.median(frequencies.reshape(-1)[1:])
    bits = frequencies >= threshold
    value = 0
    for bit in bits.reshape(-1):
        value = (value << 1) | int(bit)
    return value, width / height


def read_manifest(path: Path, root: Path) -> list[dict]:
    rows = []
    for line in path.read_text().splitlines():
        row = json.loads(line)
        absolute = root / row["path"]
        if not absolute.is_file():
            raise FileNotFoundError(absolute)
        rows.append({**row, "absolutePath": str(absolute)})
    return rows


def main() -> None:
    arguments = parse_args()
    development_paths = []
    for manifest in arguments.development_manifest:
        development_paths.extend(
            Path(row["absolutePath"])
            for row in read_manifest(manifest, arguments.eval_root)
        )
    for directory in arguments.development_dir:
        development_paths.extend(image_paths(directory))
    development_paths = sorted(set(path.resolve() for path in development_paths))

    final_rows = []
    for manifest in arguments.final_manifest:
        final_rows.extend(read_manifest(manifest, arguments.eval_root))
    final_rows.sort(key=lambda row: (row["label"], row["source"], row["orig_id"]))

    development_exact = set()
    development_perceptual = []
    for path in development_paths:
        sha = digest(path)
        phash, aspect = perceptual_hash(path)
        development_exact.add(sha)
        development_perceptual.append((phash, aspect, str(path)))

    retained, excluded, seen_final = [], [], set()
    for row in final_rows:
        path = Path(row["absolutePath"])
        sha = digest(path)
        phash, aspect = perceptual_hash(path)
        reason = None
        match = None
        if sha in development_exact:
            reason = "exact-development-duplicate"
        elif sha in seen_final:
            reason = "exact-final-duplicate"
        else:
            nearest = None
            for candidate_hash, candidate_aspect, candidate_path in development_perceptual:
                if abs(np.log(aspect / candidate_aspect)) > 0.03:
                    continue
                distance = (phash ^ candidate_hash).bit_count()
                if nearest is None or distance < nearest[0]:
                    nearest = (distance, candidate_path)
            if nearest and nearest[0] <= arguments.max_hamming:
                reason = "perceptual-development-duplicate"
                match = {"distance": nearest[0], "path": nearest[1]}
        frozen = {
            key: value for key, value in row.items() if key != "absolutePath"
        }
        frozen.update(
            {
                "sha256": sha,
                "phash64": f"{phash:016x}",
                "widthHeightRatio": aspect,
            }
        )
        if reason:
            excluded.append({**frozen, "reason": reason, "match": match})
        else:
            retained.append(frozen)
            seen_final.add(sha)

    by_label = {
        label: sum(row["label"] == label for row in retained)
        for label in ("ai", "real")
    }
    report = {
        "developmentImages": len(development_paths),
        "candidateImages": len(final_rows),
        "retainedImages": len(retained),
        "retainedByLabel": by_label,
        "excluded": excluded,
        "maxPerceptualHamming": arguments.max_hamming,
    }
    if min(by_label.values()) < 250:
        raise RuntimeError(f"too few retained images per class: {by_label}")
    arguments.output.parent.mkdir(parents=True, exist_ok=True)
    arguments.output.write_text(
        "".join(json.dumps(row, separators=(",", ":")) + "\n" for row in retained)
    )
    arguments.report.parent.mkdir(parents=True, exist_ok=True)
    arguments.report.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
