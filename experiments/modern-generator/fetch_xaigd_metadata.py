"""Fetch compact X-AIGD row metadata without downloading image payloads.

The datasets-server response contains prompts and temporary signed asset URLs.  This
script deliberately retains neither.  It freezes only the fields needed for a
model-blind, UID-grouped sample and asserts that every asset belongs to the pinned
dataset revision.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path


DATASET = "Coxy7/X-AIGD"
REVISION = "92180f32030507ab54a40d6f1b88f39d6cec8178"
ROWS_ENDPOINT = "https://datasets-server.huggingface.co/rows"
HF_API = "https://huggingface.co/api/datasets"
USER_AGENT = "FORM65-reproducible-audit/1.0"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--split", default="unlabeled_test")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--page-size", type=int, default=100)
    return parser.parse_args()


def get_json(
    url: str, retries: int = 7, expected_response_revision: str | None = None
) -> dict:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(request, timeout=45) as response:
                response_revision = response.headers.get("X-Revision")
                if (
                    expected_response_revision is not None
                    and response_revision != expected_response_revision
                ):
                    raise RuntimeError(
                        "datasets-server revision mismatch: "
                        f"expected {expected_response_revision}, got {response_revision}"
                    )
                return json.load(response)
        except urllib.error.HTTPError as error:
            if error.code not in {429, 500, 502, 503, 504} or attempt + 1 == retries:
                raise
        except (TimeoutError, urllib.error.URLError):
            if attempt + 1 == retries:
                raise
        time.sleep(min(60, 5 * 2**attempt))
    raise AssertionError("unreachable")


def rows_url(split: str, offset: int, length: int) -> str:
    query = urllib.parse.urlencode(
        {
            "dataset": DATASET,
            "config": "default",
            "split": split,
            "offset": offset,
            "length": length,
        }
    )
    return f"{ROWS_ENDPOINT}?{query}"


def fetch_page(split: str, offset: int, length: int) -> dict:
    payload = get_json(
        rows_url(split, offset, length), expected_response_revision=REVISION
    )
    if payload.get("partial"):
        raise RuntimeError(f"datasets-server returned a partial page at offset {offset}")
    return payload


def compact_row(item: dict) -> dict:
    row = item["row"]
    truncated = set(item.get("truncated_cells") or [])
    required = {"image", "generator", "uid", "width", "height"}
    if truncated & required:
        raise RuntimeError(
            f"required cell truncated at row {item.get('row_idx')}: {sorted(truncated & required)}"
        )
    image = row.get("image")
    if not isinstance(image, dict) or not isinstance(image.get("src"), str):
        raise RuntimeError(f"missing image URL at row {item.get('row_idx')}")
    parsed = urllib.parse.urlsplit(image["src"])
    expected_component = f"/--/{REVISION}/--/"
    if expected_component not in parsed.path:
        raise RuntimeError(
            f"asset revision mismatch at row {item.get('row_idx')}: {parsed.path}"
        )
    generator = row.get("generator")
    uid = row.get("uid")
    if not isinstance(generator, str) or not generator:
        raise RuntimeError(f"missing generator at row {item.get('row_idx')}")
    if not isinstance(uid, str) or not uid:
        raise RuntimeError(f"missing uid at row {item.get('row_idx')}")
    return {
        "rowIndex": int(item["row_idx"]),
        "generator": generator,
        "uid": uid,
        "width": int(row["width"]),
        "height": int(row["height"]),
        "imageFormat": row.get("image_format"),
        "assetPath": parsed.path,
    }


def identity_sha256(rows: list[dict]) -> str:
    digest = hashlib.sha256()
    for row in rows:
        digest.update(
            (
                f"{row['rowIndex']}\0{row['generator']}\0{row['uid']}\0"
                f"{row['width']}x{row['height']}\0{row['assetPath']}\n"
            ).encode()
        )
    return digest.hexdigest()


def main() -> None:
    arguments = parse_args()
    if not 1 <= arguments.workers <= 8:
        raise RuntimeError("workers must be between 1 and 8")
    if not 1 <= arguments.page_size <= 100:
        raise RuntimeError("datasets-server page size must be between 1 and 100")

    revision_url = f"{HF_API}/{urllib.parse.quote(DATASET, safe='/')}/revision/{REVISION}"
    dataset_metadata = get_json(revision_url)
    if dataset_metadata.get("sha") != REVISION:
        raise RuntimeError(
            f"dataset revision mismatch: expected {REVISION}, got {dataset_metadata.get('sha')}"
        )

    first = fetch_page(arguments.split, 0, arguments.page_size)
    total = int(first["num_rows_total"])
    offsets = list(range(arguments.page_size, total, arguments.page_size))
    pages = {0: first}
    with ThreadPoolExecutor(max_workers=arguments.workers) as executor:
        futures = {
            executor.submit(
                fetch_page,
                arguments.split,
                offset,
                min(arguments.page_size, total - offset),
            ): offset
            for offset in offsets
        }
        for completed, future in enumerate(as_completed(futures), start=1):
            offset = futures[future]
            page = future.result()
            if int(page["num_rows_total"]) != total:
                raise RuntimeError(f"row total changed at offset {offset}")
            pages[offset] = page
            if completed % 20 == 0 or completed == len(futures):
                print(f"metadata pages {completed + 1}/{len(offsets) + 1}", flush=True)

    rows = [
        compact_row(item)
        for offset in sorted(pages)
        for item in pages[offset]["rows"]
    ]
    rows.sort(key=lambda row: row["rowIndex"])
    observed_indices = [row["rowIndex"] for row in rows]
    if observed_indices != list(range(total)):
        raise RuntimeError("row indices are missing, duplicated, or out of order")

    generator_counts = dict(sorted(Counter(row["generator"] for row in rows).items()))
    uid_counts = Counter(row["uid"] for row in rows)
    report = {
        "experiment": "FORM65-X-AIGD-modern-generator-audit",
        "stage": "metadata-only; no image payload or model score read",
        "dataset": DATASET,
        "datasetRevision": REVISION,
        "config": "default",
        "split": arguments.split,
        "rowsEndpoint": ROWS_ENDPOINT,
        "rows": len(rows),
        "uniqueUids": len(uid_counts),
        "generators": generator_counts,
        "uidMultiplicity": dict(sorted(Counter(uid_counts.values()).items())),
        "metadataIdentitySha256": identity_sha256(rows),
        "records": rows,
    }
    arguments.output.parent.mkdir(parents=True, exist_ok=True)
    temporary = arguments.output.with_suffix(arguments.output.suffix + ".tmp")
    temporary.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    temporary.replace(arguments.output)
    print(json.dumps({**report, "records": None}, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
