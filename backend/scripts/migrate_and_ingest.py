"""One-time SQLite -> Neon Postgres migration + PII-scrubbed RAG chunk ingestion.

Usage:
    python backend/scripts/migrate_and_ingest.py [--force]
"""

import argparse
import json
import sqlite3
import sys
import time
from pathlib import Path

from pgvector import Vector

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.app.db import get_connection, init_app_tables, sync_proforma_index
from backend.app.services.rag import (
    build_custom_jd_chunks,
    build_proforma_chunks,
    embed_texts,
)

SQLITE_PATH = REPO_ROOT / "data" / "ras_rc18.db"


def _parse_skills_json(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, list) else []
    except json.JSONDecodeError:
        return []


def migrate_sqlite_to_postgres() -> None:
    if not SQLITE_PATH.exists():
        raise FileNotFoundError(f"SQLite database not found at {SQLITE_PATH}")

    sq = sqlite3.connect(SQLITE_PATH)
    sq.row_factory = sqlite3.Row
    pg = get_connection()

    try:
        proforma_rows = sq.execute(
            """
            SELECT id, company_name, role, profile, package_info, eligibility,
                   clean_text, has_ai_terms, raw_json, drive_urls, drive_jd_text,
                   drive_needs_ocr
            FROM proformas
            ORDER BY id
            """
        ).fetchall()
        if proforma_rows:
            with pg.cursor() as cur:
                cur.executemany(
                    """
                    INSERT INTO proformas (
                        id, company_name, role, profile, package_info, eligibility,
                        clean_text, has_ai_terms, raw_json, drive_urls, drive_jd_text,
                        drive_needs_ocr
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (id) DO UPDATE SET
                        company_name = EXCLUDED.company_name,
                        role = EXCLUDED.role,
                        profile = EXCLUDED.profile,
                        package_info = EXCLUDED.package_info,
                        eligibility = EXCLUDED.eligibility,
                        clean_text = EXCLUDED.clean_text,
                        has_ai_terms = EXCLUDED.has_ai_terms,
                        raw_json = EXCLUDED.raw_json,
                        drive_urls = EXCLUDED.drive_urls,
                        drive_jd_text = EXCLUDED.drive_jd_text,
                        drive_needs_ocr = EXCLUDED.drive_needs_ocr
                    """,
                    [
                        (
                            r["id"],
                            r["company_name"],
                            r["role"],
                            r["profile"],
                            r["package_info"],
                            r["eligibility"],
                            r["clean_text"],
                            r["has_ai_terms"] or 0,
                            r["raw_json"],
                            r["drive_urls"],
                            r["drive_jd_text"],
                            r["drive_needs_ocr"] or 0,
                        )
                        for r in proforma_rows
                    ],
                )
        print(f"Upserted {len(proforma_rows)} proformas.")

        pi_rows = sq.execute(
            "SELECT proforma_id, profile_category, sub_profile, skills_json FROM proforma_index"
        ).fetchall()
        if pi_rows:
            with pg.cursor() as cur:
                cur.executemany(
                    """
                    INSERT INTO proforma_index (
                        proforma_id, profile_category, sub_profile, skills_json
                    ) VALUES (%s, %s, %s, %s)
                    ON CONFLICT (proforma_id) DO UPDATE SET
                        profile_category = EXCLUDED.profile_category,
                        sub_profile = EXCLUDED.sub_profile,
                        skills_json = EXCLUDED.skills_json
                    """,
                    [
                        (
                            r["proforma_id"],
                            r["profile_category"],
                            r["sub_profile"],
                            r["skills_json"],
                        )
                        for r in pi_rows
                    ],
                )
        print(f"Upserted {len(pi_rows)} proforma_index rows.")

        user_rows = sq.execute(
            "SELECT id, username, password_hash, role, status, created_at FROM users"
        ).fetchall()
        if user_rows:
            with pg.cursor() as cur:
                cur.executemany(
                    """
                    INSERT INTO users (id, username, password_hash, role, status, created_at)
                    VALUES (%s, %s, %s, %s, %s, %s)
                    ON CONFLICT (id) DO UPDATE SET
                        username = EXCLUDED.username,
                        password_hash = EXCLUDED.password_hash,
                        role = EXCLUDED.role,
                        status = EXCLUDED.status
                    """,
                    [
                        (
                            r["id"],
                            r["username"],
                            r["password_hash"],
                            r["role"],
                            r["status"],
                            r["created_at"],
                        )
                        for r in user_rows
                    ],
                )
        print(f"Upserted {len(user_rows)} users.")

        skill_rows = sq.execute(
            "SELECT user_id, skill_name, known FROM user_skills"
        ).fetchall()
        if skill_rows:
            with pg.cursor() as cur:
                cur.executemany(
                    """
                    INSERT INTO user_skills (user_id, skill_name, known)
                    VALUES (%s, %s, %s)
                    ON CONFLICT (user_id, skill_name) DO UPDATE SET
                        known = EXCLUDED.known
                    """,
                    [(r["user_id"], r["skill_name"], r["known"]) for r in skill_rows],
                )
        print(f"Upserted {len(skill_rows)} user_skills rows.")

        tracking_rows = sq.execute(
            "SELECT user_id, proforma_id, status, is_starred, notes, updated_at FROM user_tracking"
        ).fetchall()
        if tracking_rows:
            with pg.cursor() as cur:
                cur.executemany(
                    """
                    INSERT INTO user_tracking (
                        user_id, proforma_id, status, is_starred, notes, updated_at
                    ) VALUES (%s, %s, %s, %s, %s, %s)
                    ON CONFLICT (user_id, proforma_id) DO UPDATE SET
                        status = EXCLUDED.status,
                        is_starred = EXCLUDED.is_starred,
                        notes = EXCLUDED.notes,
                        updated_at = EXCLUDED.updated_at
                    """,
                    [
                        (
                            r["user_id"],
                            r["proforma_id"],
                            r["status"],
                            r["is_starred"],
                            r["notes"],
                            r["updated_at"],
                        )
                        for r in tracking_rows
                    ],
                )
        print(f"Upserted {len(tracking_rows)} user_tracking rows.")

        custom_rows = sq.execute(
            """
            SELECT id, user_id, company_name, role, source, package_info, full_text,
                   profile_category, sub_profile, skills_json, created_at
            FROM custom_jds
            """
        ).fetchall()
        if custom_rows:
            with pg.cursor() as cur:
                cur.executemany(
                    """
                    INSERT INTO custom_jds (
                        id, user_id, company_name, role, source, package_info, full_text,
                        profile_category, sub_profile, skills_json, created_at
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (id) DO UPDATE SET
                        user_id = EXCLUDED.user_id,
                        company_name = EXCLUDED.company_name,
                        role = EXCLUDED.role,
                        source = EXCLUDED.source,
                        package_info = EXCLUDED.package_info,
                        full_text = EXCLUDED.full_text,
                        profile_category = EXCLUDED.profile_category,
                        sub_profile = EXCLUDED.sub_profile,
                        skills_json = EXCLUDED.skills_json
                    """,
                    [
                        (
                            r["id"],
                            r["user_id"],
                            r["company_name"],
                            r["role"],
                            r["source"],
                            r["package_info"],
                            r["full_text"],
                            r["profile_category"],
                            r["sub_profile"],
                            r["skills_json"],
                            r["created_at"],
                        )
                        for r in custom_rows
                    ],
                )
        print(f"Upserted {len(custom_rows)} custom_jds rows.")

        meta_rows = sq.execute("SELECT key, value FROM app_meta").fetchall()
        if meta_rows:
            with pg.cursor() as cur:
                cur.executemany(
                    """
                    INSERT INTO app_meta (key, value)
                    VALUES (%s, %s)
                    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
                    """,
                    [(r["key"], r["value"]) for r in meta_rows],
                )
        print(f"Upserted {len(meta_rows)} app_meta rows.")

        for table in ("users", "custom_jds"):
            pg.execute(
                f"""
                SELECT setval(
                    pg_get_serial_sequence('{table}', 'id'),
                    COALESCE((SELECT MAX(id) FROM {table}), 1),
                    (SELECT COUNT(*) > 0 FROM {table})
                )
                """
            )

        pg.commit()
    finally:
        sq.close()
        pg.close()


def _flush_chunk_batch(
    pg,
    batch_items: list[tuple[str, int]],
    batch_chunks: list[dict],
    force: bool,
) -> int:
    if not batch_chunks:
        return 0

    vectors = embed_texts(
        [c["content"] for c in batch_chunks],
        task_type="RETRIEVAL_DOCUMENT",
    )

    if force and batch_items:
        with pg.cursor() as cur:
            cur.executemany(
                "DELETE FROM rag_chunks WHERE source = %s AND proforma_id = %s",
                batch_items,
            )

    rows_to_insert = [
        (
            c["source"],
            c["proforma_id"],
            c["user_id"],
            c["company"],
            c["role"],
            c["profile"],
            c["sub_profile"],
            c["branch"],
            c["cgpa"],
            c["section"],
            c["chunk_index"],
            c["content"],
            Vector(vec),
        )
        for c, vec in zip(batch_chunks, vectors)
    ]

    with pg.cursor() as cur:
        cur.executemany(
            """
            INSERT INTO rag_chunks (
                source, proforma_id, user_id, company, role, profile, sub_profile,
                branch, cgpa, section, chunk_index, content, embedding
            ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            rows_to_insert,
        )

    pg.commit()
    return len(rows_to_insert)


def ingest_rag_chunks(force: bool = False) -> tuple[int, int]:
    pg = get_connection()
    try:
        existing_pairs: set[tuple[str, int]] = set()
        if not force:
            rows = pg.execute(
                "SELECT DISTINCT source, proforma_id FROM rag_chunks"
            ).fetchall()
            existing_pairs = {(r["source"], int(r["proforma_id"])) for r in rows}

        ras_rows = pg.execute(
            """
            SELECT p.*,
                   COALESCE(pi.profile_category, 'Other') AS profile_category,
                   COALESCE(pi.sub_profile, 'General') AS sub_profile,
                   COALESCE(pi.skills_json, '[]') AS skills_json
            FROM proformas p
            LEFT JOIN proforma_index pi ON p.id = pi.proforma_id
            ORDER BY p.id
            """
        ).fetchall()

        custom_rows = pg.execute(
            "SELECT * FROM custom_jds ORDER BY id"
        ).fetchall()

        total_items_indexed = 0
        total_chunks_inserted = 0
        pending_items: list[tuple[str, int]] = []
        pending_chunks: list[dict] = []

        for idx, row in enumerate(ras_rows, start=1):
            pair = ("ras", int(row["id"]))
            if pair in existing_pairs:
                if idx % 50 == 0 or idx == len(ras_rows):
                    print(
                        f"Progress: {idx}/{len(ras_rows)} RAS proformas checked "
                        f"({total_items_indexed} indexed, {total_chunks_inserted} chunks)",
                        flush=True,
                    )
                continue

            skills = _parse_skills_json(row["skills_json"])
            chunks = build_proforma_chunks(
                row,
                row["profile_category"],
                row["sub_profile"],
                skills,
            )
            if chunks:
                pending_items.append(pair)
                pending_chunks.extend(chunks)
                total_items_indexed += 1

            if len(pending_chunks) >= 64:
                total_chunks_inserted += _flush_chunk_batch(
                    pg, pending_items, pending_chunks, force=force
                )
                pending_items.clear()
                pending_chunks.clear()

            if idx % 50 == 0 or idx == len(ras_rows):
                print(
                    f"Progress: {idx}/{len(ras_rows)} RAS proformas checked "
                    f"({total_items_indexed} indexed, {total_chunks_inserted} chunks)",
                    flush=True,
                )

        for row in custom_rows:
            pair = ("custom", int(row["id"]))
            if pair in existing_pairs:
                continue
            chunks = build_custom_jd_chunks(row)
            if chunks:
                pending_items.append(pair)
                pending_chunks.extend(chunks)
                total_items_indexed += 1
            if len(pending_chunks) >= 64:
                total_chunks_inserted += _flush_chunk_batch(
                    pg, pending_items, pending_chunks, force=force
                )
                pending_items.clear()
                pending_chunks.clear()

        if pending_chunks:
            total_chunks_inserted += _flush_chunk_batch(
                pg, pending_items, pending_chunks, force=force
            )

        total_proformas_in_rag = pg.execute(
            "SELECT COUNT(DISTINCT (source, proforma_id)) AS cnt FROM rag_chunks"
        ).fetchone()["cnt"]
        total_chunks_in_rag = pg.execute(
            "SELECT COUNT(*) AS cnt FROM rag_chunks"
        ).fetchone()["cnt"]

        return int(total_proformas_in_rag), int(total_chunks_in_rag)
    finally:
        pg.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Migrate SQLite DB and ingest RAG chunks.")
    parser.add_argument(
        "--force",
        action="store_true",
        help="Re-chunk and re-embed all proformas even if already present in rag_chunks.",
    )
    args = parser.parse_args()

    t0 = time.perf_counter()
    print("Step 0: Initializing Postgres tables & pgvector extension...")
    init_app_tables()

    print("Step A: Migrating SQLite tables to Neon Postgres...")
    migrate_sqlite_to_postgres()

    print("Step B: Syncing proforma_index...")
    sync_proforma_index()

    print(f"Step C: Ingesting RAG chunks (force={args.force})...")
    total_docs, total_chunks = ingest_rag_chunks(force=args.force)

    elapsed = round(time.perf_counter() - t0, 2)
    print(
        f"Done! Total proformas/JDs indexed in rag_chunks: {total_docs} | "
        f"Total chunks: {total_chunks} | Elapsed: {elapsed}s"
    )


if __name__ == "__main__":
    main()
