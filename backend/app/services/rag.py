import requests
import html
import json
import os
import re
import time
from typing import Any
from google import genai
from google.genai import types

EMBED_DIM = 768
EMBED_BATCH_SIZE = 64
CHUNK_MAX_CHARS = 1000
CHUNK_OVERLAP_CHARS = 150

PII_EXCLUDED_RAW_KEYS = frozenset(
    {
        "active_hr",
        "message_for_cordinator",
        "postal_address",
        "social_media",
        "action_taken_by",
    }
)

_EMPTY_PLACEHOLDERS = frozenset(
    {
        "",
        "-",
        "--",
        "n/a",
        "na",
        "nil",
        "none",
        "not applicable",
        "not disclosed",
        "tbd",
        "null",
    }
)

_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_DRIVE_URL_RE = re.compile(
    r"https?://(?:drive|docs)\.google\.com/[^\s<>\"')\]]+", re.IGNORECASE
)
_INTL_PHONE_RE = re.compile(
    r"(?<!\w)\+\d{1,3}[\s.-]?(?:\(?\d{2,5}\)?[\s.-]?){1,3}\d{3,5}(?!\w)"
)
_INDIAN_MOBILE_RE = re.compile(
    r"(?<![\d.,₹$])\b[6-9]\d{4}[\s.-]?\d{5}\b(?![\d.,])"
)
_HYPHEN_PHONE_RE = re.compile(
    r"(?<!\d)\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b(?!\d)"
)
_LABELED_PHONE_RE = re.compile(
    r"(?i)((?:phone|ph|tel|mobile|mob|contact(?:\s+no\.?|\s+number)?)\s*[:\-–]\s*)(?:\+?\d[\d\s().-]{7,16}\d)"
)

_BLOCK_TAG_RE = re.compile(
    r"</(?:p|div|li|tr|h[1-6]|section|article)>|<br\s*/?>", re.IGNORECASE
)
_ANY_TAG_RE = re.compile(r"<[^>]+>")

_client: genai.Client | None = None


def get_genai_client() -> genai.Client:
    global _client
    if _client is None:
        api_key = os.environ.get("GEMINI_API_KEY", "").strip()
        if not api_key:
            raise RuntimeError("GEMINI_API_KEY is not set in environment.")
        _client = genai.Client(api_key=api_key)
    return _client


def scrub_pii(text: str) -> str:
    """Removes emails, phone numbers, and Google Drive/Docs links from text."""
    if not text:
        return ""
    cleaned = _DRIVE_URL_RE.sub("[REDACTED_LINK]", text)
    cleaned = _EMAIL_RE.sub("[REDACTED_EMAIL]", cleaned)
    cleaned = _LABELED_PHONE_RE.sub(r"\1[REDACTED_PHONE]", cleaned)
    cleaned = _INTL_PHONE_RE.sub("[REDACTED_PHONE]", cleaned)
    cleaned = _INDIAN_MOBILE_RE.sub("[REDACTED_PHONE]", cleaned)
    cleaned = _HYPHEN_PHONE_RE.sub("[REDACTED_PHONE]", cleaned)
    return cleaned


def clean_html(val: Any) -> str:
    """Converts HTML fragments to clean, paragraph-preserving plain text."""
    if val is None:
        return ""
    raw = str(val)
    if not raw.strip():
        return ""
    text = _BLOCK_TAG_RE.sub("\n", raw)
    text = _ANY_TAG_RE.sub(" ", text)
    text = html.unescape(text)
    lines = [" ".join(line.split()) for line in text.splitlines()]
    normalized = "\n".join(line for line in lines if line)
    normalized = scrub_pii(normalized).strip()
    if normalized.lower() in _EMPTY_PLACEHOLDERS:
        return ""
    return normalized


def _parse_raw_json(raw_val: Any) -> dict[str, Any]:
    if isinstance(raw_val, dict):
        data = raw_val
    elif isinstance(raw_val, str) and raw_val.strip():
        try:
            parsed = json.loads(raw_val)
            data = parsed if isinstance(parsed, dict) else {}
        except json.JSONDecodeError:
            data = {}
    else:
        data = {}
    return {k: v for k, v in data.items() if k not in PII_EXCLUDED_RAW_KEYS}


def parse_cgpa(raw_data: dict[str, Any]) -> float | None:
    """Extracts a valid CGPA/CPI cutoff in (0, 10] from raw_json fields."""
    for key in ("cpi_cutoff", "cpi_criteria"):
        val = raw_data.get(key)
        if val is None or val == "":
            continue
        if isinstance(val, (int, float)):
            num = float(val)
            if 0 < num <= 10:
                return round(num, 2)
            continue
        text = clean_html(val)
        if not text:
            continue
        match = re.search(r"\b(10(?:\.0+)?|\d(?:\.\d+)?)\b", text)
        if match:
            try:
                num = float(match.group(1))
                if 0 < num <= 10:
                    return round(num, 2)
            except ValueError:
                continue
    return None


def parse_branch(raw_data: dict[str, Any]) -> str:
    """Extracts readable branch eligibility from additional_eligibility (never raw bitmasks)."""
    return clean_html(raw_data.get("additional_eligibility"))


def split_text_with_overlap(
    text: str,
    max_chars: int = CHUNK_MAX_CHARS,
    overlap: int = CHUNK_OVERLAP_CHARS,
) -> list[str]:
    """Splits text into ~max_chars chunks with ~overlap chars on paragraph/sentence boundaries."""
    text = text.strip()
    if not text:
        return []
    if len(text) <= max_chars:
        return [text]

    chunks: list[str] = []
    n = len(text)
    start = 0
    min_split_floor = max_chars // 2

    while start < n:
        end = min(start + max_chars, n)
        if end < n:
            window_start = start + min_split_floor
            split_at = -1
            for sep in ("\n\n", "\n", ". ", "? ", "! ", "; ", " "):
                idx = text.rfind(sep, window_start, end)
                if idx != -1:
                    split_at = idx + len(sep)
                    break
            if split_at == -1:
                split_at = end
        else:
            split_at = end

        chunk = text[start:split_at].strip()
        if chunk:
            chunks.append(chunk)

        if split_at >= n:
            break

        next_start = max(split_at - overlap, start + 1)
        if next_start > start and text[next_start - 1 : next_start].isalnum():
            space_idx = text.find(" ", next_start, split_at)
            if space_idx != -1 and (split_at - space_idx) >= 40:
                next_start = space_idx + 1
        start = next_start

    return chunks


def _build_section_chunks(
    *,
    source: str,
    proforma_id: int,
    user_id: int | None,
    company: str,
    role: str,
    profile_cat: str,
    sub_prof: str,
    branch: str,
    cgpa: float | None,
    sections: list[tuple[str, str]],
) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    for section_name, body in sections:
        body_clean = body.strip()
        if not body_clean:
            continue
        prefix = (
            f"[Company: {company} | Role: {role} | "
            f"Profile: {profile_cat}/{sub_prof} | Section: {section_name}]\n"
        )
        parts = split_text_with_overlap(body_clean)
        for idx, part in enumerate(parts):
            result.append(
                {
                    "source": source,
                    "proforma_id": proforma_id,
                    "user_id": user_id,
                    "company": company,
                    "role": role,
                    "profile": profile_cat,
                    "sub_profile": sub_prof,
                    "branch": branch,
                    "cgpa": cgpa,
                    "section": section_name,
                    "chunk_index": idx,
                    "content": prefix + part,
                }
            )
    return result


def build_proforma_chunks(
    row: dict[str, Any],
    profile_cat: str,
    sub_prof: str,
    skills: list[str],
) -> list[dict[str, Any]]:
    """Builds PII-scrubbed, section-labeled chunks for an RAS proforma row."""
    raw_data = _parse_raw_json(row.get("raw_json"))
    company = scrub_pii((row.get("company_name") or "").strip())
    role = scrub_pii((row.get("role") or "").strip())
    profile_label = scrub_pii((row.get("profile") or "").strip())
    profile_cat_clean = (profile_cat or "Other").strip() or "Other"
    sub_prof_clean = (sub_prof or "General").strip() or "General"

    cgpa = parse_cgpa(raw_data)
    branch = parse_branch(raw_data)

    overview_lines: list[str] = [f"Company: {company}"]
    if role:
        overview_lines.append(f"Role: {role}")
    if profile_label:
        overview_lines.append(f"Portal Profile: {profile_label}")
    overview_lines.append(f"Category: {profile_cat_clean} / {sub_prof_clean}")

    loc = (
        clean_html(raw_data.get("tentative_job_location"))
        or clean_html(raw_data.get("job_location"))
        or clean_html(raw_data.get("location"))
    )
    if loc:
        overview_lines.append(f"Job Location: {loc}")

    joining = (
        clean_html(raw_data.get("joining_date"))
        or clean_html(raw_data.get("tentative_joining_date"))
        or clean_html(raw_data.get("ppo_confirming_date"))
    )
    if joining:
        overview_lines.append(f"Joining / PPO Date: {joining}")

    skill_set_raw = clean_html(raw_data.get("skill_set"))
    if skill_set_raw:
        overview_lines.append(f"Listed Skill Set: {skill_set_raw}")
    if skills:
        overview_lines.append(f"Extracted Skills: {', '.join(skills)}")

    org_type = clean_html(raw_data.get("type_of_org"))
    if org_type:
        overview_lines.append(f"Organization Type: {org_type}")
    head_office = clean_html(raw_data.get("head_office"))
    if head_office:
        overview_lines.append(f"Head Office: {head_office}")
    website = clean_html(raw_data.get("website"))
    if website:
        overview_lines.append(f"Website: {website}")

    comp_lines: list[str] = []
    seen_comp: set[str] = set()
    for label, val in (
        ("Package Info", clean_html(row.get("package_info"))),
        ("Cost to Company", clean_html(raw_data.get("cost_to_company"))),
        ("Package Details", clean_html(raw_data.get("package_details"))),
        ("CTC (INR)", clean_html(raw_data.get("ctc_inr"))),
        ("CTC (Foreign)", clean_html(raw_data.get("ctc_fr"))),
        ("Base Salary", clean_html(raw_data.get("base"))),
        ("Gross", clean_html(raw_data.get("gross"))),
        ("Take Home", clean_html(raw_data.get("take_home"))),
        ("First CTC", clean_html(raw_data.get("first_ctc"))),
        ("Joining Bonus", clean_html(raw_data.get("joining_bonus"))),
        ("Relocation Bonus", clean_html(raw_data.get("relocation_bonus"))),
        ("Retention Bonus", clean_html(raw_data.get("retention_bonus"))),
        ("Medical Allowance", clean_html(raw_data.get("medical_allowance"))),
        ("Perks", clean_html(raw_data.get("perks"))),
        ("Accommodation", clean_html(raw_data.get("accommodation"))),
        ("Bond Details", clean_html(raw_data.get("bond_details"))),
        ("Deductions", clean_html(raw_data.get("deductions"))),
    ):
        if not val or val in seen_comp:
            continue
        if label == "CTC (INR)" and val in {"0", "0.0"}:
            continue
        if label == "Base Salary" and val in {"0", "0.0"}:
            continue
        joined_so_far = "\n".join(comp_lines)
        if val in joined_so_far:
            continue
        if label == "Cost to Company" and comp_lines and comp_lines[0].startswith("Package Info:") and val in comp_lines[0]:
            continue
        seen_comp.add(val)
        comp_lines.append(f"{label}: {val}")

    elig_lines: list[str] = []
    if cgpa is not None:
        elig_lines.append(f"CGPA/CPI Cutoff: {cgpa}")
    cpi_criteria = clean_html(raw_data.get("cpi_criteria"))
    if cpi_criteria:
        elig_lines.append(f"CPI Criteria: {cpi_criteria}")
    if branch:
        elig_lines.append(f"Branch / Additional Eligibility: {branch}")
    backlog = clean_html(raw_data.get("backlog_eligibility"))
    if backlog:
        elig_lines.append(f"Backlog Eligibility: {backlog}")
    pwd = clean_html(raw_data.get("pwd"))
    if pwd:
        elig_lines.append(f"PwD: {pwd}")
    med = clean_html(raw_data.get("medical_requirements"))
    if med:
        elig_lines.append(f"Medical Requirements: {med}")

    jd_text = clean_html(raw_data.get("job_description")) or clean_html(
        row.get("clean_text")
    )
    drive_jd_text = clean_html(row.get("drive_jd_text"))

    sections = [
        ("overview", "\n".join(overview_lines)),
        ("compensation", "\n".join(comp_lines)),
        ("eligibility", "\n".join(elig_lines)),
        ("job_description", jd_text),
        ("drive_jd", drive_jd_text),
    ]

    return _build_section_chunks(
        source="ras",
        proforma_id=int(row["id"]),
        user_id=None,
        company=company,
        role=role,
        profile_cat=profile_cat_clean,
        sub_prof=sub_prof_clean,
        branch=branch,
        cgpa=cgpa,
        sections=sections,
    )


def build_custom_jd_chunks(row: dict[str, Any]) -> list[dict[str, Any]]:
    """Builds PII-scrubbed, section-labeled chunks for a private user custom JD."""
    company = scrub_pii((row.get("company_name") or "").strip())
    role = scrub_pii((row.get("role") or "").strip())
    profile_cat = (row.get("profile_category") or "Other").strip() or "Other"
    sub_prof = (row.get("sub_profile") or "General").strip() or "General"
    pkg = clean_html(row.get("package_info"))
    full_text = clean_html(row.get("full_text"))

    overview_lines = [
        f"Company: {company}",
        f"Role: {role}",
        f"Category: {profile_cat} / {sub_prof}",
        f"Source: {scrub_pii(str(row.get('source') or 'Other'))}",
    ]
    if pkg:
        overview_lines.append(f"Package Info: {pkg}")

    sections = [
        ("overview", "\n".join(overview_lines)),
        ("job_description", full_text),
    ]
    return _build_section_chunks(
        source="custom",
        proforma_id=int(row["id"]),
        user_id=int(row["user_id"]),
        company=company,
        role=role,
        profile_cat=profile_cat,
        sub_prof=sub_prof,
        branch="",
        cgpa=None,
        sections=sections,
    )


def _is_retryable_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    return any(
        token in msg
        for token in (
            "429",
            "500",
            "502",
            "503",
            "504",
            "resource_exhausted",
            "unavailable",
            "rate limit",
            "timeout",
            "timed out",
        )
    )


def _parse_retry_delay(exc: Exception) -> float:
    msg = str(exc)
    for pat in (
        r"retry in (\d+(?:\.\d+)?)s",
        r"'retryDelay':\s*'(\d+(?:\.\d+)?)s'",
        r'"retryDelay":\s*"(\d+(?:\.\d+)?)s"',
    ):
        m = re.search(pat, msg, re.IGNORECASE)
        if m:
            try:
                return float(m.group(1))
            except ValueError:
                pass
    return 0.0


def embed_texts(
    texts: list[str],
    task_type: str = "RETRIEVAL_DOCUMENT",
) -> list[list[float]]:
    if not texts:
        return []
    api_key = os.environ.get("JINA_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("JINA_API_KEY is not set in environment.")
    model = os.getenv("EMBED_MODEL", "jina-embeddings-v5-text-nano").strip()
    jina_task = "retrieval.query" if "query" in (task_type or "").lower() else "retrieval.passage"
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
    vectors: list[list[float]] = []

    for i in range(0, len(texts), EMBED_BATCH_SIZE):
        batch = texts[i : i + EMBED_BATCH_SIZE]
        payload = {
            "model": model,
            "task": jina_task,
            "dimensions": EMBED_DIM,
            "normalized": True,
            "input": batch,
        }
        last_err: Exception | None = None
        for attempt in range(1, 6):
            try:
                resp = requests.post(
                    "https://api.jina.ai/v1/embeddings",
                    headers=headers,
                    json=payload,
                    timeout=30,
                )
                if resp.status_code == 200:
                    data = sorted(resp.json()["data"], key=lambda x: x["index"])
                    vectors.extend(list(item["embedding"]) for item in data)
                    last_err = None
                    break
                last_err = RuntimeError(f"Jina HTTP {resp.status_code}: {resp.text[:200]}")
            except Exception as exc:
                last_err = exc
            time.sleep(min(20, 3 * attempt))
        if last_err is not None:
            raise last_err
    return vectors


def embed_query(query: str) -> list[float]:
    vectors = embed_texts([query], task_type="RETRIEVAL_QUERY")
    return vectors[0]
def index_custom_jd(db: Any, row: dict[str, Any]) -> int:
    """Chunk, embed (Jina 768-d), and upsert a user-owned custom JD into rag_chunks."""
    chunks = build_custom_jd_chunks(row)
    uid = int(row["user_id"])
    jd_id = int(row["id"])

    db.execute(
        "DELETE FROM rag_chunks WHERE source = 'custom' AND proforma_id = %s AND user_id = %s",
        (jd_id, uid),
    )
    if not chunks:
        db.execute("DELETE FROM rag_cache WHERE user_id = %s", (uid,))
        db.commit()
        return 0

    vectors = embed_texts([c["content"] for c in chunks], task_type="RETRIEVAL_DOCUMENT")

    cols = {
        r["column_name"]
        for r in db.execute(
            "SELECT column_name FROM information_schema.columns WHERE table_name = 'rag_chunks'"
        ).fetchall()
    }
    preferred = [
        "source", "proforma_id", "user_id", "company", "role", "profile",
        "sub_profile", "branch", "cgpa", "section", "chunk_index", "content", "embedding",
    ]
    insert_cols = [c for c in preferred if c in cols and (c == "embedding" or c in chunks[0])]
    placeholders = ", ".join("%s::vector" if c == "embedding" else "%s" for c in insert_cols)
    sql = f"INSERT INTO rag_chunks ({', '.join(insert_cols)}) VALUES ({placeholders})"

    params = []
    for ch, vec in zip(chunks, vectors):
        vec_lit = "[" + ",".join(f"{float(v):.6f}" for v in vec) + "]"
        params.append(tuple(vec_lit if c == "embedding" else ch[c] for c in insert_cols))

    with db.cursor() as cur:
        cur.executemany(sql, params)
    db.execute("DELETE FROM rag_cache WHERE user_id = %s", (uid,))
    db.commit()
    return len(chunks)
RRF_K = 60

_FTS_STOP_WORDS = {
    "a", "an", "and", "any", "are", "as", "ask", "asking", "asks", "at", "about",
    "be", "been", "break", "by", "can", "companies", "company", "could", "description",
    "did", "do", "does", "down", "explicitly", "for", "from", "give", "has", "have",
    "how", "in", "is", "it", "its", "job", "jobs", "list", "me", "mention", "mentioned",
    "mentions", "of", "offer", "offered", "offers", "on", "or", "placement", "placements",
    "please", "proforma", "proformas", "require", "required", "requires", "role", "roles",
    "should", "skill", "skills", "tell", "that", "the", "their", "them", "they", "this",
    "to", "was", "were", "what", "when", "where", "which", "who", "want", "with", "work", "working",
    "would",
}


def build_fts_tsquery(query: str) -> tuple[list[str], list[str]]:
    """Extract discriminative query terms for IDF-weighted Postgres FTS plus symbol tech terms."""
    q_low = (query or "").lower()
    raw_tokens = re.findall(r"[a-z0-9]+", q_low)
    terms: list[str] = []
    seen: set[str] = set()
    for tok in raw_tokens:
        if len(tok) < 2 and tok != "c":
            continue
        if tok in _FTS_STOP_WORDS:
            continue
        if tok not in seen:
            seen.add(tok)
            terms.append(tok)

    symbol_patterns: list[str] = []
    for sym in ("c++", "c#", ".net"):
        if sym in q_low:
            symbol_patterns.append(f"%{sym}%")

    return terms, symbol_patterns


def retrieve_chunks(
    db: Any,
    query: str,
    user_id: int | None,
    profile_filter: str = "All",
    top_k: int = 6,
    mode: str = "hybrid",
) -> list[dict[str, Any]]:
    """Retrieve top-k chunks via vector-only, Postgres IDF-weighted Hybrid RRF, or FTS fallback."""
    where_params: list[Any] = []
    if user_id is not None:
        where_params.append(int(user_id))
    if profile_filter and profile_filter.lower() != "all":
        where_params.append(profile_filter)

    def _where(alias: str = "") -> str:
        pfx = f"{alias}." if alias else ""
        clauses: list[str] = []
        if user_id is None:
            clauses.append(f"{pfx}user_id IS NULL")
        else:
            clauses.append(f"({pfx}user_id IS NULL OR {pfx}user_id = %s)")
        if profile_filter and profile_filter.lower() != "all":
            clauses.append(f"{pfx}profile = %s")
        return " AND ".join(clauses)

    where_sql = _where()

    try:
        q_vec = embed_query(query)
        vec_lit = "[" + ",".join(f"{float(v):.6f}" for v in q_vec) + "]"
    except Exception:
        # Graceful FTS-only fallback if Jina embeddings API is temporarily unavailable
        terms, symbol_patterns = build_fts_tsquery(query)
        if not terms and not symbol_patterns:
            return []
        where_c = _where("c")
        fts_sql = f"""
            SELECT c.source, c.proforma_id, c.company, c.role, c.profile, c.sub_profile,
                   c.section, c.content,
                   0.55::double precision AS similarity,
                   TRUE AS has_lex_hit
            FROM rag_chunks c
            WHERE {where_c}
              AND (
                  (cardinality(%s::text[]) > 0 AND c.content_tsv @@ to_tsquery('english', array_to_string(%s::text[], ' | ')))
                  OR (cardinality(%s::text[]) > 0 AND c.content ILIKE ANY(%s::text[]))
              )
            ORDER BY ts_rank_cd(c.content_tsv, to_tsquery('english', COALESCE(NULLIF(array_to_string(%s::text[], ' | '), ''), 'job'))) DESC
            LIMIT %s
        """
        safe_terms = [t for t in terms if re.fullmatch(r"[a-z0-9]+", t)]
        return db.execute(
            fts_sql,
            [*where_params, safe_terms, safe_terms, symbol_patterns, symbol_patterns, safe_terms, top_k],
        ).fetchall()

    if (mode or "hybrid").lower() == "vector":
        sql = f"""
            SELECT source, proforma_id, company, role, profile, sub_profile,
                   section, content,
                   1 - (embedding <=> %s::vector) AS similarity
            FROM rag_chunks
            WHERE {where_sql}
            ORDER BY embedding <=> %s::vector
            LIMIT %s
        """
        return db.execute(sql, [vec_lit, *where_params, vec_lit, top_k]).fetchall()

    terms, symbol_patterns = build_fts_tsquery(query)
    if not terms and not symbol_patterns:
        return retrieve_chunks(db, query, user_id, profile_filter, top_k=top_k, mode="vector")

    where_rc = _where("rc")
    where_c = _where("c")

    # Postgres-native IDF-weighted FTS + pgvector cosine fused via RRF (k=60)
    sql = f"""
        WITH corpus AS (
            SELECT GREATEST(COUNT(*), 1)::double precision AS n
            FROM rag_chunks
            WHERE {where_sql}
        ),
        q_terms AS (
            SELECT term,
                   plainto_tsquery('english', term) AS tsq
            FROM unnest(%s::text[]) AS term
            WHERE plainto_tsquery('english', term) <> ''::tsquery
        ),
        term_idf AS (
            SELECT qt.term,
                   qt.tsq,
                   LN(
                       ((SELECT n FROM corpus) + 1.0)
                       / (
                           (
                               SELECT COUNT(*)
                               FROM rag_chunks rc
                               WHERE {where_rc}
                                 AND rc.content_tsv @@ qt.tsq
                           ) + 1.0
                       )
                   ) AS idf
            FROM q_terms qt
        ),
        vec AS (
            SELECT id,
                   1 - (embedding <=> %s::vector) AS similarity,
                   ROW_NUMBER() OVER (ORDER BY embedding <=> %s::vector) AS r_vec
            FROM rag_chunks
            WHERE {where_sql}
            ORDER BY embedding <=> %s::vector
            LIMIT 30
        ),
        fts_scored AS (
            SELECT c.id,
                   SUM(
                       ti.idf * (
                           1.0
                           + CASE WHEN c.company ILIKE ('%%' || ti.term || '%%') THEN 2.0 ELSE 0.0 END
                       )
                   ) AS lex_score
            FROM rag_chunks c
            JOIN term_idf ti ON c.content_tsv @@ ti.tsq
            WHERE {where_c}
            GROUP BY c.id
            UNION ALL
            SELECT c.id,
                   6.0::double precision AS lex_score
            FROM rag_chunks c
            WHERE {where_c}
              AND cardinality(%s::text[]) > 0
              AND c.content ILIKE ANY(%s::text[])
        ),
        fts AS (
            SELECT id,
                   ROW_NUMBER() OVER (ORDER BY SUM(lex_score) DESC) AS r_fts
            FROM fts_scored
            GROUP BY id
            ORDER BY SUM(lex_score) DESC
            LIMIT 30
        ),
        fused AS (
            SELECT COALESCE(vec.id, fts.id) AS id,
                   COALESCE(vec.similarity, 0.0) AS vec_sim,
                   (fts.id IS NOT NULL) AS has_lex_hit,
                   COALESCE(1.0 / (%s + vec.r_vec), 0.0)
                     + COALESCE(1.0 / (%s + fts.r_fts), 0.0) AS rrf_score
            FROM vec
            FULL OUTER JOIN fts ON vec.id = fts.id
        )
        SELECT c.source, c.proforma_id, c.company, c.role, c.profile, c.sub_profile,
               c.section, c.content,
               GREATEST(fused.vec_sim, 1 - (c.embedding <=> %s::vector)) AS similarity,
               fused.rrf_score,
               fused.has_lex_hit
        FROM fused
        JOIN rag_chunks c ON c.id = fused.id
        ORDER BY fused.rrf_score DESC
        LIMIT %s
    """
    params = [
        *where_params,
        terms,
        *where_params,
        vec_lit, vec_lit, *where_params, vec_lit,
        *where_params,
        *where_params, symbol_patterns, symbol_patterns,
        RRF_K, RRF_K,
        vec_lit, top_k,
    ]
    return db.execute(sql, params).fetchall()
