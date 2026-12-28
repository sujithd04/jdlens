"""Backfill precomputed proforma tags into proforma_index.

Usage:
    python -m backend.scripts.backfill_tags --dry-run
    python -m backend.scripts.backfill_tags --apply
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[2]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from backend.app.db import ensure_proforma_tag_columns, get_connection
from backend.app.services.proforma_parser import parse_proforma_tags


_PINNED_SAMPLE_IDS = []


def _select_sample_rows(records: list[tuple[dict, dict]], limit: int = 20) -> list[tuple[dict, dict]]:
    """Always includes pinned audit IDs plus remaining edge-case/flagged rows."""
    by_id = {int(row["id"]): (row, parsed) for row, parsed in records}
    picked: list[tuple[dict, dict]] = []
    seen_ids: set[int] = set()

    for pid in _PINNED_SAMPLE_IDS:
        if pid in by_id and pid not in seen_ids:
            seen_ids.add(pid)
            picked.append(by_id[pid])

    flagged = [r for r in records if r[1]["ctc_needs_review"]]
    non_inr = [r for r in records if not r[1]["ctc_needs_review"] and r[1]["ctc_currency"] != "INR"]
    monthly = [
        r for r in records
        if not r[1]["ctc_needs_review"] and r[1]["ctc_currency"] == "INR" and r[1]["ctc_period"] == "monthly"
    ]
    undisclosed = [
        r for r in records
        if not r[1]["ctc_needs_review"]
        and r[1]["ctc_currency"] == "INR"
        and r[1]["ctc_period"] == "annual"
        and r[1]["ctc_max_lpa"] is None
    ]

    def _take(bucket: list[tuple[dict, dict]], max_n: int) -> None:
        count = 0
        for row, parsed in bucket:
            if count >= max_n or len(picked) >= limit:
                break
            pid = int(row["id"])
            if pid in seen_ids:
                continue
            seen_ids.add(pid)
            picked.append((row, parsed))
            count += 1

    _take(flagged, 5)
    _take(non_inr, 2)
    _take(monthly, 2)
    _take(undisclosed, 2)
    if len(picked) < limit:
        _take(records, limit - len(picked))

    return picked


def run_dry_run() -> None:
    conn = get_connection()
    try:
        rows = conn.execute(
            """
            SELECT
                p.id,
                p.company_name,
                p.role,
                p.profile,
                p.package_info,
                p.eligibility,
                p.clean_text,
                p.drive_jd_text,
                p.raw_json,
                pi.profile_category,
                pi.sub_profile
            FROM proformas p
            LEFT JOIN proforma_index pi ON pi.proforma_id = p.id
            ORDER BY p.id ASC
            """
        ).fetchall()
    finally:
        conn.close()

    records = [(dict(r), parse_proforma_tags(dict(r))) for r in rows]

    total = len(records)
    inr_annual_parsed = sum(1 for _, p in records if p["ctc_max_lpa"] is not None)
    null_count = total - inr_annual_parsed
    non_inr_count = sum(1 for _, p in records if p["ctc_max_lpa"] is None and p["ctc_currency"] != "INR")
    monthly_count = sum(
        1 for _, p in records
        if p["ctc_max_lpa"] is None and p["ctc_currency"] == "INR" and p["ctc_period"] == "monthly"
    )
    undisclosed_or_unparsed = null_count - non_inr_count - monthly_count
    review_count = sum(1 for _, p in records if p["ctc_needs_review"])
    base_parsed_count = sum(1 for _, p in records if p["base_lpa"] is not None)
    cgpa_count = sum(1 for _, p in records if p["min_cgpa"] is not None)
    loc_count = sum(1 for _, p in records if p["location_tag"])

    print("=== Dry-Run Summary (Read-Only) ===")
    print(f"Total proformas:            {total}")
    print(f"Parsed INR annual CTC:      {inr_annual_parsed}")
    print(f"Parsed INR annual Base:     {base_parsed_count}")
    print(f"NULL ctc_max_lpa total:     {null_count}")
    print(f"  - Non-INR currency:       {non_inr_count}")
    print(f"  - Monthly stipend:        {monthly_count}")
    print(f"  - Undisclosed / unparsed: {undisclosed_or_unparsed}")
    print(f"ctc_needs_review = True:    {review_count}")
    print(f"Parsed location_tag:        {loc_count}")
    print(f"Parsed min_cgpa:            {cgpa_count}")
    print()

    samples = _select_sample_rows(records, limit=20)
    print(f"=== {len(samples)} Sample Rows (Edge Cases & Flagged First) ===")
    for idx, (row, p) in enumerate(samples, start=1):
        raw_pkg = " ".join((row.get("package_info") or "").split())
        if len(raw_pkg) > 140:
            raw_pkg = raw_pkg[:137] + "..."
        print(f"[{idx:02d}] id={row['id']} | {row.get('company_name', '')} — {row.get('role', '')}")
        print(f"     raw package_info: {raw_pkg!r}")
        print(
            f"     parsed: min={p['ctc_min_lpa']}, max={p['ctc_max_lpa']}, base={p['base_lpa']}, "
            f"curr={p['ctc_currency']}, period={p['ctc_period']}, review={p['ctc_needs_review']}, "
            f"short={p['ctc_raw_short']!r}"
        )
        print(
            f"     meta:   loc={p['location_tag']!r}, cgpa={p['min_cgpa']}, role_tags={p['role_tags']}"
        )


def run_apply() -> None:
    conn = get_connection()
    try:
        ensure_proforma_tag_columns(conn)
        conn.commit()

        rows = conn.execute(
            """
            SELECT
                p.id,
                p.company_name,
                p.role,
                p.profile,
                p.package_info,
                p.eligibility,
                p.clean_text,
                p.drive_jd_text,
                p.raw_json,
                pi.profile_category,
                pi.sub_profile
            FROM proformas p
            JOIN proforma_index pi ON pi.proforma_id = p.id
            ORDER BY p.id ASC
            """
        ).fetchall()
        conn.commit()

        updated = 0
        null_ctc = 0
        review_count = 0
        with conn.transaction():
            for r in rows:
                row = dict(r)
                p = parse_proforma_tags(row)
                if p["ctc_max_lpa"] is None:
                    null_ctc += 1
                if p["ctc_needs_review"]:
                    review_count += 1
                conn.execute(
                    """
                    UPDATE proforma_index
                    SET
                        ctc_min_lpa = %s,
                        ctc_max_lpa = %s,
                        base_lpa = %s,
                        ctc_currency = %s,
                        ctc_period = %s,
                        ctc_raw_short = %s,
                        ctc_needs_review = %s,
                        location_tag = %s,
                        min_cgpa = %s,
                        role_tags = %s
                    WHERE proforma_id = %s
                    """,
                    (
                        p["ctc_min_lpa"],
                        p["ctc_max_lpa"],
                        p["base_lpa"],
                        p["ctc_currency"],
                        p["ctc_period"],
                        p["ctc_raw_short"],
                        p["ctc_needs_review"],
                        p["location_tag"],
                        p["min_cgpa"],
                        p["role_tags"],
                        row["id"],
                    ),
                )
                updated += 1
        conn.commit()
        print(
            f"Applied tag backfill to {updated} proforma_index rows "
            f"(NULL ctc_max_lpa={null_ctc}, ctc_needs_review={review_count})."
        )
    finally:
        conn.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Backfill precomputed proforma tags.")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--dry-run", action="store_true", help="Read-only preview (default).")
    group.add_argument("--apply", action="store_true", help="Write parsed tags to proforma_index.")
    args = parser.parse_args()

    if args.apply:
        run_apply()
    else:
        run_dry_run()


if __name__ == "__main__":
    main()
