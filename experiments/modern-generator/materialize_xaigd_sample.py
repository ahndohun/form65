"""Download only the preregistered X-AIGD rows and freeze their byte identity."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import PIL
from PIL import Image

from fetch_xaigd_metadata import REVISION, fetch_page


MAX_IMAGE_BYTES = 32 * 1024 * 1024
MIN_URL_LIFETIME_SECONDS = 300
USER_AGENT = "FORM65-reproducible-audit/1.0"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--selection", type=Path, required=True)
    parser.add_argument("--output-root", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--workers", type=int, default=4)
    return parser.parse_args()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def safe_component(value: str) -> str:
    normalized = re.sub(r"[^A-Za-z0-9._-]+", "-", value).strip("-.")
    return normalized[:96] or "item"


def extension_for(row: dict, asset_url: str) -> str:
    suffix = Path(urllib.parse.urlsplit(asset_url).path).suffix.lower()
    if suffix in {".jpg", ".jpeg", ".png", ".webp"}:
        return ".jpg" if suffix == ".jpeg" else suffix
    image_format = str(row.get("imageFormat") or "").lower()
    return {"jpeg": ".jpg", "jpg": ".jpg", "png": ".png", "webp": ".webp"}.get(
        image_format, ".img"
    )


def expires_epoch(asset_url: str) -> int:
    values = urllib.parse.parse_qs(urllib.parse.urlsplit(asset_url).query).get("Expires")
    if not values:
        raise RuntimeError("signed asset URL has no Expires parameter")
    expires = int(values[0])
    if expires - int(time.time()) < MIN_URL_LIFETIME_SECONDS:
        raise RuntimeError(f"signed asset URL expires too soon: {expires}")
    return expires


def download(asset_url: str, destination: Path, retries: int = 4) -> dict:
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_suffix(destination.suffix + ".part")
    for attempt in range(retries):
        try:
            request = urllib.request.Request(asset_url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=90) as response:
                content_type = response.headers.get("Content-Type", "")
                if not (
                    content_type.startswith("image/")
                    or content_type in {"application/octet-stream", "binary/octet-stream"}
                ):
                    raise RuntimeError(f"unexpected content type: {content_type}")
                declared = response.headers.get("Content-Length")
                if declared is not None and int(declared) > MAX_IMAGE_BYTES:
                    raise RuntimeError(f"declared image exceeds byte cap: {declared}")
                digest = hashlib.sha256()
                size = 0
                with temporary.open("wb") as handle:
                    while True:
                        chunk = response.read(1024 * 1024)
                        if not chunk:
                            break
                        size += len(chunk)
                        if size > MAX_IMAGE_BYTES:
                            raise RuntimeError(f"image exceeds {MAX_IMAGE_BYTES} byte cap")
                        digest.update(chunk)
                        handle.write(chunk)
            temporary.replace(destination)
            return {
                "bytes": size,
                "sha256": digest.hexdigest(),
                "contentType": content_type,
            }
        except (TimeoutError, urllib.error.URLError, urllib.error.HTTPError):
            temporary.unlink(missing_ok=True)
            if attempt + 1 == retries:
                raise
            time.sleep(min(30, 3 * 2**attempt))
    raise AssertionError("unreachable")


def inspect_image(path: Path) -> dict:
    with Image.open(path) as opened:
        opened.verify()
    with Image.open(path) as opened:
        width, height = opened.size
        mode = opened.mode
        image_format = opened.format
        rgb = opened.convert("RGB")
        pixel_sha256 = hashlib.sha256(rgb.tobytes()).hexdigest()
    return {
        "decodedWidth": width,
        "decodedHeight": height,
        "decodedMode": mode,
        "decodedFormat": image_format,
        "pixelSha256": pixel_sha256,
    }


def report_identity(records: list[dict]) -> str:
    digest = hashlib.sha256()
    for row in sorted(records, key=lambda item: item["rowIndex"]):
        digest.update(
            (
                f"{row['rowIndex']}\0{row['generator']}\0{row['uid']}\0"
                f"{row['sha256']}\0{row['pixelSha256']}\0{row['localPath']}\n"
            ).encode()
        )
    return digest.hexdigest()


def main() -> None:
    arguments = parse_args()
    if not 1 <= arguments.workers <= 8:
        raise RuntimeError("workers must be between 1 and 8")
    selection = json.loads(arguments.selection.read_text())
    if selection.get("datasetRevision") != REVISION:
        raise RuntimeError("selection revision mismatch")
    selected = {int(row["rowIndex"]): row for row in selection["records"]}
    if len(selected) != selection.get("images") or len(selected) != 1170:
        raise RuntimeError(f"expected 1,170 unique selected rows, got {len(selected)}")

    script_sha256 = sha256_file(Path(__file__))
    records: list[dict] = []
    page_offsets = sorted({(row_index // 100) * 100 for row_index in selected})
    for page_number, offset in enumerate(page_offsets, start=1):
        page = fetch_page("labeled_test", offset, 100)
        items = {
            int(item["row_idx"]): item
            for item in page["rows"]
            if int(item["row_idx"]) in selected
        }
        expected_indices = {
            row_index for row_index in selected if offset <= row_index < offset + 100
        }
        if set(items) != expected_indices:
            raise RuntimeError(f"selected row mismatch on page offset {offset}")

        jobs = []
        with ThreadPoolExecutor(max_workers=arguments.workers) as executor:
            for row_index in sorted(items):
                selected_row = selected[row_index]
                api_row = items[row_index]["row"]
                if (
                    api_row.get("generator") != selected_row["generator"]
                    or api_row.get("uid") != selected_row["uid"]
                ):
                    raise RuntimeError(f"row identity changed at {row_index}")
                asset_url = api_row["image"]["src"]
                parsed = urllib.parse.urlsplit(asset_url)
                if selected_row["assetPath"] != parsed.path:
                    raise RuntimeError(f"asset path changed at {row_index}")
                expires = expires_epoch(asset_url)
                extension = extension_for(selected_row, asset_url)
                name = (
                    f"{row_index:05d}-{safe_component(selected_row['generator'])}-"
                    f"{safe_component(selected_row['uid'])}{extension}"
                )
                destination = arguments.output_root / "clean" / "ai" / name
                future = executor.submit(download, asset_url, destination)
                jobs.append((future, selected_row, destination, expires))

            for future, selected_row, destination, expires in jobs:
                byte_record = future.result()
                decoded = inspect_image(destination)
                if (decoded["decodedWidth"], decoded["decodedHeight"]) != (
                    selected_row["width"],
                    selected_row["height"],
                ):
                    raise RuntimeError(
                        f"decoded dimensions changed at row {selected_row['rowIndex']}: "
                        f"{decoded['decodedWidth']}x{decoded['decodedHeight']} != "
                        f"{selected_row['width']}x{selected_row['height']}"
                    )
                records.append(
                    {
                        **selected_row,
                        "localPath": str(destination.relative_to(arguments.output_root)),
                        "signedUrlExpiresEpochObserved": expires,
                        **byte_record,
                        **decoded,
                    }
                )

        partial = {
            "experiment": selection["experiment"],
            "stage": "partial materialization; not valid for inference",
            "datasetRevision": REVISION,
            "selectionIdentitySha256": selection["selectionIdentitySha256"],
            "records": sorted(records, key=lambda row: row["rowIndex"]),
        }
        partial_path = arguments.report.with_suffix(arguments.report.suffix + ".partial")
        partial_path.parent.mkdir(parents=True, exist_ok=True)
        partial_path.write_text(json.dumps(partial, indent=2, sort_keys=True) + "\n")
        print(
            f"pages {page_number}/{len(page_offsets)}; images {len(records)}/1170",
            flush=True,
        )

    report = {
        "experiment": selection["experiment"],
        "stage": "clean image materialization complete; no model score read",
        "dataset": selection["dataset"],
        "datasetRevision": REVISION,
        "config": selection["config"],
        "split": selection["split"],
        "selectionIdentitySha256": selection["selectionIdentitySha256"],
        "materializerSha256": script_sha256,
        "pillowVersion": PIL.__version__,
        "images": len(records),
        "bytes": sum(row["bytes"] for row in records),
        "materializedIdentitySha256": report_identity(records),
        "records": sorted(records, key=lambda row: row["rowIndex"]),
    }
    if report["images"] != 1170:
        raise RuntimeError(f"incomplete materialization: {report['images']}/1170")
    temporary = arguments.report.with_suffix(arguments.report.suffix + ".tmp")
    temporary.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    temporary.replace(arguments.report)
    arguments.report.with_suffix(arguments.report.suffix + ".partial").unlink(
        missing_ok=True
    )
    print(json.dumps({**report, "records": None}, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
