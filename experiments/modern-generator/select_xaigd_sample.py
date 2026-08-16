"""Select a generator-balanced, UID-disjoint X-AIGD sample without model input."""

from __future__ import annotations

import argparse
import hashlib
import json
from collections import Counter
from pathlib import Path


EXPECTED_DATASET = "Coxy7/X-AIGD"
EXPECTED_REVISION = "92180f32030507ab54a40d6f1b88f39d6cec8178"
EXPECTED_SPLIT = "labeled_test"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--metadata", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--paired-groups", type=int, default=50)
    parser.add_argument("--extra-per-generator", type=int, default=40)
    return parser.parse_args()


def uid_rank(uid: str) -> str:
    return hashlib.sha256(f"{EXPECTED_REVISION}\0uid\0{uid}".encode()).hexdigest()


def row_rank(generator: str, uid: str) -> str:
    return hashlib.sha256(
        f"{EXPECTED_REVISION}\0extra\0{generator}\0{uid}".encode()
    ).hexdigest()


def generator_order(generator: str) -> str:
    return hashlib.sha256(
        f"{EXPECTED_REVISION}\0generator-order\0{generator}".encode()
    ).hexdigest()


def selection_identity(rows: list[dict]) -> str:
    digest = hashlib.sha256()
    for row in rows:
        digest.update(
            (
                f"{row['uid']}\0{row['generator']}\0{row['rowIndex']}\0"
                f"{row['uidRankSha256']}\0{row['assetPath']}\n"
            ).encode()
        )
    return digest.hexdigest()


def main() -> None:
    arguments = parse_args()
    if arguments.paired_groups < 1 or arguments.extra_per_generator < 0:
        raise RuntimeError("paired-groups must be positive and extra-per-generator nonnegative")
    metadata = json.loads(arguments.metadata.read_text())
    expected = {
        "dataset": EXPECTED_DATASET,
        "datasetRevision": EXPECTED_REVISION,
        "split": EXPECTED_SPLIT,
    }
    for field, value in expected.items():
        if metadata.get(field) != value:
            raise RuntimeError(
                f"metadata {field} mismatch: expected {value}, got {metadata.get(field)}"
            )

    by_uid: dict[str, dict[str, dict]] = {}
    pairs: set[tuple[str, str]] = set()
    for row in metadata["records"]:
        pair = (row["generator"], row["uid"])
        if pair in pairs:
            raise RuntimeError(f"duplicate generator/uid pair: {pair}")
        pairs.add(pair)
        ranked = {**row, "uidRankSha256": uid_rank(row["uid"])}
        by_uid.setdefault(row["uid"], {})[row["generator"]] = ranked

    generators = sorted({row["generator"] for row in metadata["records"]})
    if len(generators) != 13:
        raise RuntimeError(f"expected 13 generators, got {len(generators)}: {generators}")
    complete_uids = [
        uid for uid, rows in by_uid.items() if set(rows) == set(generators)
    ]
    complete_uids.sort(key=lambda uid: (uid_rank(uid), uid))
    if len(complete_uids) < arguments.paired_groups:
        raise RuntimeError(
            f"only {len(complete_uids)} complete UID groups; need {arguments.paired_groups}"
        )
    selected_paired_uids = complete_uids[: arguments.paired_groups]
    selected = [
        by_uid[uid][generator]
        for uid in selected_paired_uids
        for generator in generators
    ]
    used_uids = set(selected_paired_uids)
    generator_round_order = sorted(
        generators, key=lambda generator: (generator_order(generator), generator)
    )
    candidates = {
        generator: sorted(
            (
                row
                for uid, rows in by_uid.items()
                if uid not in used_uids and (row := rows.get(generator)) is not None
            ),
            key=lambda row: (row_rank(generator, row["uid"]), row["rowIndex"]),
        )
        for generator in generators
    }
    pointers = {generator: 0 for generator in generators}
    for _round in range(arguments.extra_per_generator):
        for generator in generator_round_order:
            pointer = pointers[generator]
            rows = candidates[generator]
            while pointer < len(rows) and rows[pointer]["uid"] in used_uids:
                pointer += 1
            if pointer == len(rows):
                raise RuntimeError(
                    f"cannot fill {arguments.extra_per_generator} extra UID-disjoint rows "
                    f"for {generator}"
                )
            chosen = rows[pointer]
            pointers[generator] = pointer + 1
            used_uids.add(chosen["uid"])
            selected.append(chosen)

    selected.sort(key=lambda row: (row["uid"], row["generator"], row["rowIndex"]))
    uid_counts = Counter(row["uid"] for row in selected)
    expected_multiplicity = {1, len(generators)} if arguments.extra_per_generator else {len(generators)}
    if set(uid_counts.values()) != expected_multiplicity:
        raise RuntimeError(f"unexpected UID multiplicities: {Counter(uid_counts.values())}")
    counts = Counter(row["generator"] for row in selected)
    per_generator = arguments.paired_groups + arguments.extra_per_generator
    if set(counts.values()) != {per_generator}:
        raise RuntimeError(f"unbalanced selection: {dict(counts)}")

    report = {
        "experiment": "FORM65-X-AIGD-modern-generator-audit",
        "stage": "model-blind selection; no image payload or model score read",
        "role": "one-way modern-generator positive-only audit",
        "dataset": EXPECTED_DATASET,
        "datasetRevision": EXPECTED_REVISION,
        "config": "default",
        "split": EXPECTED_SPLIT,
        "metadataIdentitySha256": metadata["metadataIdentitySha256"],
        "selectionRule": (
            "rank complete 13-generator UID groups by SHA256(revision\\0uid\\0uid); "
            "select first 50 groups and every generator row; then add 40 rows per "
            "generator in deterministic generator round-robin order, ranked by "
            "SHA256(revision\\0extra\\0generator\\0uid), with every extra UID globally unique"
        ),
        "pairedUidGroups": arguments.paired_groups,
        "extraPerGenerator": arguments.extra_per_generator,
        "perGenerator": per_generator,
        "images": len(selected),
        "completeUidGroupsAvailable": len(complete_uids),
        "uniqueUids": len(uid_counts),
        "uidMultiplicity": dict(sorted(Counter(uid_counts.values()).items())),
        "generators": dict(sorted(counts.items())),
        "selectionIdentitySha256": selection_identity(selected),
        "records": selected,
    }
    arguments.output.parent.mkdir(parents=True, exist_ok=True)
    temporary = arguments.output.with_suffix(arguments.output.suffix + ".tmp")
    temporary.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    temporary.replace(arguments.output)
    print(json.dumps({**report, "records": None}, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
