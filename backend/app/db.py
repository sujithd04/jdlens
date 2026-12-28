from contextlib import contextmanager
import json
import os
from pathlib import Path
import queue
import time
from dotenv import load_dotenv
import psycopg
from pgvector.psycopg import register_vector
from psycopg.pq import TransactionStatus
from psycopg.rows import dict_row

_DNS_CACHE: dict[str, tuple[str, float]] = {}
_POOL: queue.LifoQueue[tuple[psycopg.Connection, float]] = queue.LifoQueue(maxsize=6)
_POOL_IDLE_TTL = 180.0
_POOL_PING_AFTER = 60.0


def _resolve_doh_ipv4(host: str) -> str | None:
    import requests

    cached = _DNS_CACHE.get(host)
    if cached and cached[1] > time.time():
        return cached[0]

    for url in (
        f"https://1.1.1.1/dns-query?name={host}&type=A",
        f"https://8.8.8.8/resolve?name={host}&type=A",
    ):
        try:
            r = requests.get(url, headers={"Accept": "application/dns-json"}, timeout=5)
            if r.status_code == 200:
                for ans in r.json().get("Answer", []):
                    if ans.get("type") == 1 and ans.get("data"):
                        ip = str(ans["data"]).strip()
                        _DNS_CACHE[host] = (ip, time.time() + 300)
                        return ip
        except Exception:
            continue
    return None


def _connect_pg(conninfo: str, **kwargs):
    from urllib.parse import urlparse

    kwargs.setdefault("connect_timeout", 15)
    host = urlparse(conninfo).hostname or ""

    cached = _DNS_CACHE.get(host)
    if cached and cached[1] > time.time() and "hostaddr" not in kwargs:
        try:
            return psycopg.connect(conninfo, hostaddr=cached[0], **kwargs)
        except psycopg.OperationalError:
            _DNS_CACHE.pop(host, None)

    last_err = None
    for attempt in range(1, 5):
        try:
            return psycopg.connect(conninfo, **kwargs)
        except psycopg.OperationalError as exc:
            last_err = exc
            msg = str(exc).lower()
            if host and ("getaddrinfo" in msg or "resolve host" in msg or "could not translate" in msg):
                ip = _resolve_doh_ipv4(host)
                if ip:
                    try:
                        return psycopg.connect(conninfo, hostaddr=ip, **kwargs)
                    except psycopg.OperationalError as exc2:
                        last_err = exc2
                        _DNS_CACHE.pop(host, None)
            if attempt < 4:
                time.sleep(1.5 * attempt)
    raise last_err


ROOT_ENV = Path(__file__).resolve().parents[2] / ".env"
if ROOT_ENV.exists():
    load_dotenv(ROOT_ENV)

INDEX_VERSION = "2"


def get_database_url() -> str:
    url = os.getenv("DATABASE_URL", "").strip()
    if not url:
        raise RuntimeError("DATABASE_URL is not set. Add your Neon Postgres URL to .env.")
    return url


def get_connection() -> psycopg.Connection:
    conn = _connect_pg(
        get_database_url(),
        row_factory=dict_row,
        prepare_threshold=None,
    )
    register_vector(conn)
    return conn


def _checkout_pooled_connection() -> psycopg.Connection:
    now = time.time()
    while True:
        try:
            conn, last_used = _POOL.get_nowait()
        except queue.Empty:
            return get_connection()

        if conn.closed or conn.broken or (now - last_used > _POOL_IDLE_TTL):
            try:
                conn.close()
            except Exception:
                pass
            continue

        if now - last_used > _POOL_PING_AFTER:
            try:
                conn.execute("SELECT 1")
                conn.commit()
            except Exception:
                try:
                    conn.close()
                except Exception:
                    pass
                continue

        return conn


def _return_pooled_connection(conn: psycopg.Connection) -> None:
    if conn.closed or conn.broken:
        try:
            conn.close()
        except Exception:
            pass
        return

    try:
        if conn.info.transaction_status != TransactionStatus.IDLE:
            conn.rollback()
    except Exception:
        try:
            conn.close()
        except Exception:
            pass
        return

    try:
        _POOL.put_nowait((conn, time.time()))
    except queue.Full:
        try:
            conn.close()
        except Exception:
            pass


@contextmanager
def db_connection():
    """Borrows a warm Neon Postgres connection from the in-process pool."""
    conn = _checkout_pooled_connection()
    try:
        yield conn
    except Exception:
        try:
            if not conn.closed and not conn.broken:
                conn.rollback()
        except Exception:
            pass
        raise
    finally:
        _return_pooled_connection(conn)


def get_db():
    """FastAPI dependency that borrows a pooled Neon Postgres connection."""
    with db_connection() as conn:
        yield conn


def ensure_proforma_tag_columns(conn: psycopg.Connection) -> None:
    """Idempotently adds parsed tag columns and indexes to proforma_index and custom_jds."""
    column_defs = (
        "ctc_min_lpa REAL",
        "ctc_max_lpa REAL",
        "base_lpa REAL",
        "ctc_currency TEXT",
        "ctc_period TEXT",
        "ctc_raw_short TEXT",
        "ctc_needs_review BOOLEAN DEFAULT FALSE",
        "location_tag TEXT",
        "min_cgpa REAL",
        "role_tags TEXT[] DEFAULT '{}'",
    )
    for table in ("proforma_index", "custom_jds"):
        for col_def in column_defs:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {col_def};")
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_proforma_index_ctc_max ON proforma_index (ctc_max_lpa DESC NULLS LAST);"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_proforma_index_base ON proforma_index (base_lpa DESC NULLS LAST);"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_proforma_index_role_tags ON proforma_index USING GIN (role_tags);"
    )


def init_app_tables() -> None:
    """Creates all relational + pgvector tables and indexes in Neon Postgres."""
    conn = _connect_pg(
        get_database_url(),
        row_factory=dict_row,
        prepare_threshold=None,
    )
    try:
        conn.execute("CREATE EXTENSION IF NOT EXISTS vector;")
        conn.commit()
        register_vector(conn)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id SERIAL PRIMARY KEY,
                username TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'user',
                status TEXT NOT NULL DEFAULT 'pending',
                created_at TIMESTAMPTZ DEFAULT NOW()
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at TIMESTAMPTZ DEFAULT NOW(),
                expires_at BIGINT NOT NULL
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);")

        conn.execute("""
            CREATE TABLE IF NOT EXISTS proformas (
                id INTEGER PRIMARY KEY,
                company_name TEXT,
                role TEXT,
                profile TEXT,
                package_info TEXT,
                eligibility TEXT,
                clean_text TEXT,
                has_ai_terms INTEGER DEFAULT 0,
                raw_json TEXT,
                drive_urls TEXT,
                drive_jd_text TEXT,
                drive_needs_ocr INTEGER DEFAULT 0,
                search_tsv TSVECTOR GENERATED ALWAYS AS (
                    to_tsvector(
                        'english',
                        coalesce(company_name, '') || ' ' ||
                        coalesce(role, '') || ' ' ||
                        coalesce(profile, '') || ' ' ||
                        coalesce(clean_text, '') || ' ' ||
                        coalesce(drive_jd_text, '')
                    )
                ) STORED
            )
        """)
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_proformas_search_tsv ON proformas USING GIN(search_tsv);"
        )

        conn.execute("""
            CREATE TABLE IF NOT EXISTS proforma_index (
                proforma_id INTEGER PRIMARY KEY REFERENCES proformas(id) ON DELETE CASCADE,
                profile_category TEXT,
                sub_profile TEXT,
                skills_json TEXT
            )
        """)
        conn.execute("""
            CREATE INDEX IF NOT EXISTS idx_proforma_index_profile
            ON proforma_index(profile_category, sub_profile);
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS user_tracking (
                user_id INTEGER NOT NULL,
                visitor_id TEXT NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
                proforma_id INTEGER NOT NULL,
                status TEXT NOT NULL DEFAULT 'unreviewed',
                is_starred INTEGER NOT NULL DEFAULT 0,
                notes TEXT NOT NULL DEFAULT '',
                updated_at TIMESTAMPTZ DEFAULT NOW(),
                PRIMARY KEY (user_id, visitor_id, proforma_id)
            )
        """)
        conn.execute(
            "ALTER TABLE user_tracking ADD COLUMN IF NOT EXISTS visitor_id TEXT NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000';"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_user_tracking_visitor ON user_tracking(visitor_id, proforma_id);"
        )

        conn.execute("""
            CREATE TABLE IF NOT EXISTS user_skills (
                user_id INTEGER NOT NULL,
                skill_name TEXT NOT NULL,
                known INTEGER NOT NULL DEFAULT 1,
                PRIMARY KEY (user_id, skill_name)
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS custom_jds (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL,
                visitor_id TEXT NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
                company_name TEXT NOT NULL,
                role TEXT NOT NULL,
                source TEXT NOT NULL DEFAULT 'Other',
                package_info TEXT NOT NULL DEFAULT '',
                full_text TEXT NOT NULL,
                profile_category TEXT NOT NULL DEFAULT 'Other',
                sub_profile TEXT NOT NULL DEFAULT 'General',
                skills_json TEXT NOT NULL DEFAULT '[]',
                created_at TIMESTAMPTZ DEFAULT NOW()
            )
        """)
        conn.execute(
            "ALTER TABLE custom_jds ADD COLUMN IF NOT EXISTS visitor_id TEXT NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000';"
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_custom_jds_user ON custom_jds(user_id);")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_custom_jds_visitor ON custom_jds(visitor_id);")

        conn.execute("""
            CREATE TABLE IF NOT EXISTS app_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS rag_chunks (
                id BIGSERIAL PRIMARY KEY,
                source TEXT NOT NULL DEFAULT 'ras',
                proforma_id INTEGER NOT NULL,
                user_id INTEGER NULL,
                company TEXT NOT NULL DEFAULT '',
                role TEXT NOT NULL DEFAULT '',
                profile TEXT NOT NULL DEFAULT 'Other',
                sub_profile TEXT NOT NULL DEFAULT 'General',
                branch TEXT NOT NULL DEFAULT '',
                cgpa DOUBLE PRECISION NULL,
                section TEXT NOT NULL,
                chunk_index INTEGER NOT NULL DEFAULT 0,
                content TEXT NOT NULL,
                content_tsv TSVECTOR GENERATED ALWAYS AS (
                    to_tsvector(
                        'english',
                        coalesce(company, '') || ' ' ||
                        coalesce(role, '') || ' ' ||
                        coalesce(content, '')
                    )
                ) STORED,
                embedding VECTOR(768) NOT NULL,
                created_at TIMESTAMPTZ DEFAULT NOW()
            )
        """)
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_rag_chunks_embedding ON rag_chunks USING hnsw (embedding vector_cosine_ops);"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_rag_chunks_tsv ON rag_chunks USING GIN(content_tsv);"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_rag_chunks_tenant_source_pid ON rag_chunks(user_id, source, proforma_id);"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_rag_chunks_profile ON rag_chunks(profile);"
        )
        conn.execute("ALTER TABLE rag_chunks ADD COLUMN IF NOT EXISTS visitor_id TEXT NULL;")
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_rag_chunks_visitor ON rag_chunks(visitor_id);"
        )

        conn.execute("""
            CREATE TABLE IF NOT EXISTS rag_cache (
                cache_key TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                visitor_id TEXT NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
                query_text TEXT NOT NULL,
                answer_text TEXT NOT NULL,
                citations_json TEXT NOT NULL DEFAULT '[]',
                abstained BOOLEAN NOT NULL DEFAULT FALSE,
                route TEXT NOT NULL DEFAULT 'rag',
                created_at TIMESTAMPTZ DEFAULT NOW()
            )
        """)
        conn.execute(
            "ALTER TABLE rag_cache ADD COLUMN IF NOT EXISTS visitor_id TEXT NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000';"
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_rag_cache_visitor ON rag_cache(visitor_id);")

        conn.execute("""
            CREATE TABLE IF NOT EXISTS rag_logs (
                id BIGSERIAL PRIMARY KEY,
                user_id INTEGER NULL,
                visitor_id TEXT NULL,
                query_text TEXT NOT NULL,
                route TEXT NOT NULL DEFAULT 'rag',
                cache_hit BOOLEAN NOT NULL DEFAULT FALSE,
                abstained BOOLEAN NOT NULL DEFAULT FALSE,
                retry_count INTEGER NOT NULL DEFAULT 0,
                prompt_tokens INTEGER NOT NULL DEFAULT 0,
                completion_tokens INTEGER NOT NULL DEFAULT 0,
                total_tokens INTEGER NOT NULL DEFAULT 0,
                estimated_cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0.0,
                latency_ms INTEGER NOT NULL DEFAULT 0,
                top_similarity DOUBLE PRECISION NULL,
                retrieved_count INTEGER NOT NULL DEFAULT 0,
                citations_json TEXT NOT NULL DEFAULT '[]',
                created_at TIMESTAMPTZ DEFAULT NOW()
            )
        """)
        conn.execute("ALTER TABLE rag_logs ADD COLUMN IF NOT EXISTS visitor_id TEXT NULL;")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_rag_logs_created ON rag_logs(created_at DESC);")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_rag_logs_visitor ON rag_logs(visitor_id);")

        conn.execute("""
            CREATE TABLE IF NOT EXISTS user_resumes (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                label TEXT NOT NULL DEFAULT '',
                filename TEXT NOT NULL DEFAULT '',
                page_count INTEGER NOT NULL DEFAULT 1,
                full_text TEXT NOT NULL DEFAULT '',
                tech_skills_text TEXT NOT NULL DEFAULT '',
                extracted_skills_json TEXT NOT NULL DEFAULT '[]',
                is_active BOOLEAN NOT NULL DEFAULT FALSE,
                created_at TIMESTAMPTZ DEFAULT NOW(),
                updated_at TIMESTAMPTZ DEFAULT NOW()
            )
        """)
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_user_resumes_user_active ON user_resumes(user_id, is_active);"
        )

        conn.execute("""
            CREATE TABLE IF NOT EXISTS user_learning_queue (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                skill_name TEXT NOT NULL,
                role_tag TEXT NOT NULL DEFAULT 'General',
                sort_order INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'to_learn',
                priority TEXT NOT NULL DEFAULT 'medium',
                notes TEXT NOT NULL DEFAULT '',
                source_proforma_id INTEGER NULL,
                created_at TIMESTAMPTZ DEFAULT NOW(),
                updated_at TIMESTAMPTZ DEFAULT NOW()
            )
        """)
        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_user_learning_queue_user_skill ON user_learning_queue(user_id, LOWER(skill_name));"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_user_learning_queue_user_tag_order ON user_learning_queue(user_id, role_tag, sort_order);"
        )

        ensure_proforma_tag_columns(conn)
        conn.commit()
    finally:
        conn.close()


def sync_proforma_index() -> None:
    """Backfills any missing proforma_index rows without slowing down cold starts."""
    from .services.proforma_parser import parse_proforma_tags
    from .services.skills import classify_profile, extract_skills

    rebuild_flag = os.getenv("REBUILD_PROFORMA_INDEX", "").strip().lower() in {
        "1",
        "true",
        "yes",
    }

    with db_connection() as conn:
        meta_row = conn.execute(
            "SELECT value FROM app_meta WHERE key = 'proforma_index_version'"
        ).fetchone()
        stored_version = meta_row["value"] if meta_row else None
        needs_full_rebuild = rebuild_flag or (stored_version != INDEX_VERSION)

        if needs_full_rebuild:
            conn.execute("DELETE FROM proforma_index")

        missing_rows = conn.execute("""
            SELECT p.id, p.company_name, p.profile, p.role, p.package_info,
                   p.eligibility, p.raw_json, p.clean_text, p.drive_jd_text
            FROM proformas p
            LEFT JOIN proforma_index pi ON p.id = pi.proforma_id
            WHERE pi.proforma_id IS NULL
        """).fetchall()

        if missing_rows:
            to_insert = []
            for r in missing_rows:
                full_text = f"{r['clean_text'] or ''}\n\n{r['drive_jd_text'] or ''}".strip()
                profile_cat, sub_prof = classify_profile(
                    r["profile"] or "", r["role"] or "", full_text
                )
                skills = extract_skills(full_text)
                tags = parse_proforma_tags({
                    **r,
                    "profile_category": profile_cat,
                    "sub_profile": sub_prof,
                })
                to_insert.append((
                    r["id"],
                    profile_cat,
                    sub_prof,
                    json.dumps(skills),
                    tags["ctc_min_lpa"],
                    tags["ctc_max_lpa"],
                    tags["base_lpa"],
                    tags["ctc_currency"],
                    tags["ctc_period"],
                    tags["ctc_raw_short"],
                    bool(tags["ctc_needs_review"]),
                    tags["location_tag"],
                    tags["min_cgpa"],
                    list(tags["role_tags"] or []),
                ))
            with conn.cursor() as cur:
                cur.executemany(
                    """
                    INSERT INTO proforma_index (
                        proforma_id, profile_category, sub_profile, skills_json,
                        ctc_min_lpa, ctc_max_lpa, base_lpa, ctc_currency, ctc_period,
                        ctc_raw_short, ctc_needs_review, location_tag, min_cgpa, role_tags
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (proforma_id) DO UPDATE SET
                        profile_category = EXCLUDED.profile_category,
                        sub_profile = EXCLUDED.sub_profile,
                        skills_json = EXCLUDED.skills_json,
                        ctc_min_lpa = EXCLUDED.ctc_min_lpa,
                        ctc_max_lpa = EXCLUDED.ctc_max_lpa,
                        base_lpa = EXCLUDED.base_lpa,
                        ctc_currency = EXCLUDED.ctc_currency,
                        ctc_period = EXCLUDED.ctc_period,
                        ctc_raw_short = EXCLUDED.ctc_raw_short,
                        ctc_needs_review = EXCLUDED.ctc_needs_review,
                        location_tag = EXCLUDED.location_tag,
                        min_cgpa = EXCLUDED.min_cgpa,
                        role_tags = EXCLUDED.role_tags
                    """,
                    to_insert,
                )

        if needs_full_rebuild:
            conn.execute(
                """
                INSERT INTO app_meta (key, value)
                VALUES ('proforma_index_version', %s)
                ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value
                """,
                (INDEX_VERSION,),
            )

        conn.commit()