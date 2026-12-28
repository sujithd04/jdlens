import html
import json
import re
from typing import Optional
import psycopg
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from ..auth import get_current_user
from ..db import db_connection, get_db
from ..services.proforma_parser import parse_proforma_tags
from ..services.rag import index_custom_jd
from ..services.skills import CANONICAL_SKILL_MAP, classify_profile, extract_skills

router = APIRouter(prefix="/api/proformas", tags=["Proformas"])

_RAS_LIST_CACHE: list[dict] | None = None


class TrackingUpdate(BaseModel):
    status: str = "unreviewed"
    is_starred: bool = False
    notes: str = ""


class CustomJDCreate(BaseModel):
    company_name: str
    role: str
    source: str = "Other"
    package_info: str = ""
    location: str = ""
    deadline: str = ""
    required_skills: list[str] = []
    preferred_skills: list[str] = []
    full_text: str


def _combined_text(row: dict) -> str:
    return f"{row.get('clean_text') or ''}\n\n{row.get('drive_jd_text') or ''}".strip()


def _parse_skills_json(raw: Optional[str]) -> list[str]:
    if not raw:
        return []
    try:
        data = json.loads(raw)
        return data if isinstance(data, list) else []
    except json.JSONDecodeError:
        return []


_EMPTY_PLACEHOLDERS = {
    "", "-", "--", "n/a", "na", "nil", "none",
    "not applicable", "not disclosed", "tbd", "null",
}

_MONEY_UNIT_TAIL = (
    r"(?:\s*(?:lpa|lakhs?(?:\s+per\s+annum)?|lacs?(?:\s+p\.a\.)?|cr|crores?|k|"
    r"per\s+annum|p\.a\.|/\s*annum|per\s+month|pm|/\s*month))?"
)
_MONEY_NUM_PAT = (
    rf"(?:\u20b9|rs\.?|inr|usd|\$|\u20ac|\u00a3)?\s*\d[\d,]*(?:\.\d+)?{_MONEY_UNIT_TAIL}"
)

_CTC_RE = re.compile(
    rf"\b(?:annual\s+|total\s+)?(?:t?ctc|cost\s+to\s+company|total\s+package|compensation|package|stipend)"
    rf"\s*(?:is|of|:|-|\u2013)?\s*({_MONEY_NUM_PAT})",
    re.IGNORECASE,
)

_ANY_MONEY_RE = re.compile(
    rf"(?:\u20b9|rs\.?|inr|usd|\$|\u20ac|\u00a3)\s*\d[\d,]*(?:\.\d+)?{_MONEY_UNIT_TAIL}"
    rf"|\b\d+(?:\.\d+)?\s*(?:lpa|lakhs?\s+per\s+annum|lacs?\s+p\.a\.|lakhs?|lacs?|crores?)\b",
    re.IGNORECASE,
)

_BASE_SALARY_RE = re.compile(
    r"\b(?:annual\s+|monthly\s+)?"
    r"(?:"
    r"(?:base|fixed|take[- ]?home|in[- ]?hand|gross)\s+(?:salary|pay|ctc|component|package)"
    r"|(?:take[- ]?home|in[- ]?hand)"
    r"|(?:base|fixed|gross)\s*[:\-\u2013]"
    r")"
    rf"\s*(?:is|of|:|-|\u2013)?\s*({_MONEY_NUM_PAT})",
    re.IGNORECASE,
)

_LOCATION_RE = re.compile(
    r"(?:^|\n)\s*(?:tentative\s+)?(?:job\s+|work\s+|posting\s+)?location(?:s)?\s*[:\-\u2013]\s*([^\n\r|;]+)",
    re.IGNORECASE,
)

_LOCATION_INLINE_RE = re.compile(
    r"\b(?:tentative\s+)?(?:job\s+|work\s+|posting\s+)?location(?:s)?\s*[:\-\u2013]\s*([^\n\r|;]+)",
    re.IGNORECASE,
)

_JOINING_RE = re.compile(
    r"\b(?:tentative\s+|expected\s+)?(?:date\s+of\s+joining|joining\s+(?:date|timeline|month|schedule|period)|doj|joining(?!\s*bonus))"
    r"\s*[:\-\u2013]\s*([^\n\r.;|]+)",
    re.IGNORECASE,
)


def _clean_field(val: object) -> str:
    if val is None:
        return ""
    text = re.sub(r"<[^>]+>", " ", str(val))
    text = " ".join(html.unescape(text).split())
    if text.lower() in _EMPTY_PLACEHOLDERS:
        return ""
    return text


def _format_money_value(val: object) -> str:
    cleaned = _clean_field(val)
    if not cleaned:
        return ""
    if re.fullmatch(
        r"(?:\u20b9|rs\.?|inr)?\s*0+(?:\.0+)?(?:\s*(?:lpa|lakhs?|lacs?|k))?",
        cleaned,
        re.IGNORECASE,
    ):
        return ""

    pure_num = re.fullmatch(
        r"(?:(?:\u20b9|rs\.?|inr)\s*)?(\d[\d,]*(?:\.\d+)?)",
        cleaned,
        re.IGNORECASE,
    )
    if pure_num:
        try:
            num = float(pure_num.group(1).replace(",", ""))
        except ValueError:
            return cleaned
        if num <= 0:
            return ""
        if num >= 100_000:
            lakhs = num / 100_000
            lpa = (
                str(int(lakhs))
                if lakhs.is_integer()
                else f"{lakhs:.2f}".rstrip("0").rstrip(".")
            )
            return f"\u20b9{lpa} LPA"
        if num >= 1000:
            if num.is_integer():
                return f"\u20b9{int(num):,}"
            return f"\u20b9{num:,.2f}".rstrip("0").rstrip(".")
    return cleaned


def _parse_raw_json(raw_val: object) -> dict:
    if isinstance(raw_val, dict):
        return raw_val
    if isinstance(raw_val, str) and raw_val.strip():
        try:
            parsed = json.loads(raw_val)
            return parsed if isinstance(parsed, dict) else {}
        except json.JSONDecodeError:
            return {}
    return {}


def extract_header_fields(row: dict) -> dict[str, str]:
    d = dict(row)
    raw_data = _parse_raw_json(d.get("raw_json"))

    ctc_text = _clean_field(raw_data.get("cost_to_company"))
    pkg_details_text = _clean_field(raw_data.get("package_details"))
    pkg_info_text = _clean_field(d.get("package_info"))
    clean_text = d.get("clean_text") or ""
    drive_jd_text = d.get("drive_jd_text") or ""
    jd_html_text = _clean_field(raw_data.get("job_description"))

    ctc = ""
    for key in ("ctc_inr", "ctc_fr", "first_ctc"):
        ctc = _format_money_value(raw_data.get(key))
        if ctc:
            break
    if not ctc:
        for txt in (ctc_text, pkg_details_text, pkg_info_text):
            if not txt:
                continue
            m = _CTC_RE.search(txt) or _ANY_MONEY_RE.search(txt)
            if m:
                val = m.group(1) if m.lastindex else m.group(0)
                ctc = _format_money_value(val)
                if ctc:
                    break
    if not ctc:
        for txt in (clean_text, drive_jd_text):
            if not txt:
                continue
            m = _CTC_RE.search(txt)
            if m:
                ctc = _format_money_value(m.group(1))
                if ctc:
                    break

    base_salary = ""
    for key in ("base", "take_home", "gross"):
        base_salary = _format_money_value(raw_data.get(key))
        if base_salary:
            break
    if not base_salary:
        for txt in (ctc_text, pkg_details_text, pkg_info_text, clean_text, drive_jd_text):
            if not txt:
                continue
            m = _BASE_SALARY_RE.search(txt)
            if m:
                base_salary = _format_money_value(m.group(1))
                if base_salary:
                    break

    location = ""
    for key in ("tentative_job_location", "job_location", "location"):
        location = _clean_field(raw_data.get(key))
        if location:
            break
    if not location:
        for txt in (clean_text, pkg_info_text, drive_jd_text):
            if not txt:
                continue
            m = _LOCATION_RE.search(txt) or _LOCATION_INLINE_RE.search(txt)
            if m:
                loc = _clean_field(m.group(1))
                if loc:
                    location = loc[:120].rstrip(" ,;-")
                    break

    joining = ""
    for key in (
        "joining_date", "tentative_joining_date", "date_of_joining",
        "doj", "joining_timeline", "joining", "ppo_confirming_date",
    ):
        joining = _clean_field(raw_data.get(key))
        if joining:
            break
    if not joining:
        for txt in (clean_text, pkg_info_text, jd_html_text, drive_jd_text):
            if not txt:
                continue
            m = _JOINING_RE.search(txt)
            if m:
                cand = _clean_field(m.group(1))
                if cand:
                    joining = cand[:100].rstrip(" ,;-")
                    break

    return {
        "ctc": ctc,
        "base_salary": base_salary,
        "location": location,
        "joining": joining,
    }


def _get_ras_list_cache() -> list[dict]:
    """Loads and caches slim list-view metadata once so /api/proformas never transfers full JD blobs."""
    global _RAS_LIST_CACHE
    if _RAS_LIST_CACHE is not None:
        return _RAS_LIST_CACHE

    with db_connection() as db:
        rows = db.execute("""
            SELECT p.id, p.company_name, p.role, p.profile, p.package_info, p.raw_json, p.clean_text,
                   CASE WHEN TRIM(COALESCE(p.drive_jd_text, '')) != '' THEN 1 ELSE 0 END AS has_drive_jd,
                   COALESCE(pi.profile_category, 'Other') AS profile_category,
                   COALESCE(pi.sub_profile, 'General') AS sub_profile,
                   COALESCE(pi.skills_json, '[]') AS skills_json,
                   pi.ctc_min_lpa, pi.ctc_max_lpa, pi.base_lpa, pi.ctc_currency,
                   pi.ctc_period, pi.ctc_raw_short, pi.ctc_needs_review,
                   pi.location_tag, pi.min_cgpa, pi.role_tags
            FROM proformas p
            LEFT JOIN proforma_index pi ON p.id = pi.proforma_id
            ORDER BY p.id DESC
        """).fetchall()

    cached_items: list[dict] = []
    for r in rows:
        hdr = extract_header_fields(r)
        cached_items.append({
            "source": "ras",
            "id": r["id"],
            "company_name": r["company_name"] or "",
            "role": r["role"] or "",
            "profile": r["profile"] or "",
            "profile_category": r["profile_category"],
            "sub_profile": r["sub_profile"],
            "package_info": r["package_info"] or "",
            "ctc": hdr.get("ctc", ""),
            "location": hdr.get("location", ""),
            "has_drive_jd": bool(r["has_drive_jd"]),
            "skills": _parse_skills_json(r["skills_json"]),
            "ctc_min_lpa": r["ctc_min_lpa"],
            "ctc_max_lpa": r["ctc_max_lpa"],
            "base_lpa": r["base_lpa"],
            "ctc_currency": r["ctc_currency"],
            "ctc_period": r["ctc_period"],
            "ctc_raw_short": r["ctc_raw_short"],
            "ctc_needs_review": bool(r["ctc_needs_review"]),
            "location_tag": r["location_tag"],
            "min_cgpa": r["min_cgpa"],
            "role_tags": list(r["role_tags"] or []),
        })

    if cached_items:
        _RAS_LIST_CACHE = cached_items
    return cached_items


@router.get("")
def list_proformas(
    q: Optional[str] = Query(default=None, description="Keyword or FTS query"),
    profile: str = Query(default="All"),
    sub_profile: str = Query(default="All"),
    skill: Optional[str] = None,
    skills: Optional[str] = None,
    status: Optional[str] = None,
    starred_only: bool = False,
    include_custom: bool = True,
    sort: str = Query(default="newest"),
    min_ctc: Optional[str] = Query(default=None),
    role_tag: Optional[str] = Query(default=None),
    limit: int = Query(default=40, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    current_user: dict = Depends(get_current_user),
):
    uid = current_user["id"]
    q_clean = q.strip() if q else ""
    q_lower = q_clean.lower()
    matched_ids: Optional[set[int]] = None

    if q_clean:
        with db_connection() as db:
            has_special_punct = bool(re.search(r"[+#./\\]", q_clean))
            fts_rows = []
            if not has_special_punct:
                fts_rows = db.execute(
                    """
                    SELECT id FROM proformas
                    WHERE search_tsv @@ websearch_to_tsquery('english', %s)
                    """,
                    (q_clean,),
                ).fetchall()
            if fts_rows:
                matched_ids = {r["id"] for r in fts_rows}
            else:
                like_pat = f"%{q_lower}%"
                fallback_rows = db.execute(
                    """
                    SELECT id FROM proformas
                    WHERE LOWER(
                        coalesce(company_name, '') || ' ' ||
                        coalesce(role, '') || ' ' ||
                        coalesce(profile, '') || ' ' ||
                        coalesce(clean_text, '') || ' ' ||
                        coalesce(drive_jd_text, '')
                    ) LIKE %s
                    """,
                    (like_pat,),
                ).fetchall()
                matched_ids = {r["id"] for r in fallback_rows}

    profile_filter = (profile or "All").strip()
    sub_filter = (sub_profile or "All").strip()
    has_profile_filter = bool(profile_filter and profile_filter.lower() != "all")
    has_sub_filter = bool(sub_filter and sub_filter.lower() != "all")
    status_filter = status.strip() if status and status.strip().lower() != "all" else None
    sort_key = (sort or "newest").strip().lower()
    if sort_key not in {"newest", "ctc_desc", "ctc_asc", "base_desc"}:
        sort_key = "newest"
    min_ctc_val: Optional[float] = None
    if min_ctc is not None:
        raw_min = min_ctc.strip()
        if raw_min and raw_min.lower() != "all":
            try:
                min_ctc_val = float(raw_min)
            except ValueError:
                min_ctc_val = None
    role_tag_filter = (
        role_tag.strip().lower()
        if role_tag and role_tag.strip() and role_tag.strip().lower() != "all"
        else None
    )
    required_skills: set[str] = set()
    if skill and skill.strip():
        s = skill.strip()
        required_skills.add(CANONICAL_SKILL_MAP.get(s.lower(), s))
    if skills and skills.strip():
        for part in skills.split(","):
            s = part.strip()
            if s:
                required_skills.add(CANONICAL_SKILL_MAP.get(s.lower(), s))

    results = []
    tracking_map: dict[int, dict] = {}

    if uid != 0:
        with db_connection() as db:
            if include_custom and not starred_only and (not status_filter or status_filter == "interested"):
                custom_where = ["user_id = %s"]
                custom_params: list = [uid]
                if q_clean:
                    custom_where.append(
                        "(company_name ILIKE %s OR role ILIKE %s OR full_text ILIKE %s)"
                    )
                    custom_params.extend([f"%{q_lower}%"] * 3)
                if has_profile_filter:
                    custom_where.append("COALESCE(profile_category, 'Other') = %s")
                    custom_params.append(profile_filter)
                if has_sub_filter:
                    custom_where.append("COALESCE(sub_profile, 'General') = %s")
                    custom_params.append(sub_filter)

                custom_sql = f"""
                    SELECT id, company_name, role, source, package_info,
                           COALESCE(profile_category, 'Other') AS profile_category,
                           COALESCE(sub_profile, 'General') AS sub_profile,
                           COALESCE(skills_json, '[]') AS skills_json,
                           ctc_min_lpa, ctc_max_lpa, base_lpa, ctc_currency,
                           ctc_period, ctc_raw_short, ctc_needs_review,
                           location_tag, min_cgpa, role_tags
                    FROM custom_jds
                    WHERE {' AND '.join(custom_where)}
                    ORDER BY id DESC
                """
                for cr in db.execute(custom_sql, custom_params).fetchall():
                    row_skills = _parse_skills_json(cr["skills_json"])
                    if required_skills and not required_skills.issubset(set(row_skills)):
                        continue
                    cr_role_tags = list(cr["role_tags"] or [])
                    if min_ctc_val is not None and (
                        cr["ctc_max_lpa"] is None or cr["ctc_max_lpa"] < min_ctc_val
                    ):
                        continue
                    if role_tag_filter and not any(
                        rt.lower() == role_tag_filter for rt in cr_role_tags
                    ):
                        continue
                    hdr = extract_header_fields({"package_info": cr["package_info"]})
                    results.append({
                        "source": "custom",
                        "id": cr["id"],
                        "company_name": cr["company_name"],
                        "role": cr["role"],
                        "profile": cr["source"],
                        "profile_category": cr["profile_category"],
                        "sub_profile": cr["sub_profile"],
                        "package_info": cr["package_info"],
                        "ctc": hdr.get("ctc", ""),
                        "location": hdr.get("location", ""),
                        "has_drive_jd": False,
                        "skills": row_skills,
                        "ctc_min_lpa": cr["ctc_min_lpa"],
                        "ctc_max_lpa": cr["ctc_max_lpa"],
                        "base_lpa": cr["base_lpa"],
                        "ctc_currency": cr["ctc_currency"],
                        "ctc_period": cr["ctc_period"],
                        "ctc_raw_short": cr["ctc_raw_short"],
                        "ctc_needs_review": bool(cr["ctc_needs_review"]),
                        "location_tag": cr["location_tag"],
                        "min_cgpa": cr["min_cgpa"],
                        "role_tags": cr_role_tags,
                        "status": "interested",
                        "is_starred": False,
                        "has_notes": False,
                    })

            t_rows = db.execute(
                "SELECT proforma_id, status, is_starred, notes FROM user_tracking WHERE user_id = %s",
                (uid,),
            ).fetchall()
            for tr in t_rows:
                tracking_map[tr["proforma_id"]] = tr

    for base_item in _get_ras_list_cache():
        pid = base_item["id"]
        if matched_ids is not None and pid not in matched_ids:
            continue
        if has_profile_filter and base_item["profile_category"] != profile_filter:
            continue
        if has_sub_filter and base_item["sub_profile"] != sub_filter:
            continue
        if required_skills and not required_skills.issubset(set(base_item["skills"])):
            continue
        if min_ctc_val is not None and (
            base_item["ctc_max_lpa"] is None or base_item["ctc_max_lpa"] < min_ctc_val
        ):
            continue
        if role_tag_filter and not any(
            rt.lower() == role_tag_filter for rt in (base_item.get("role_tags") or [])
        ):
            continue

        tr = tracking_map.get(pid)
        item_status = (tr["status"] if tr and tr.get("status") else "unreviewed")
        item_starred = bool(tr["is_starred"]) if tr else False
        item_notes = bool((tr.get("notes") or "").strip()) if tr else False

        if status_filter and item_status != status_filter:
            continue
        if starred_only and not item_starred:
            continue

        results.append({
            **base_item,
            "status": item_status,
            "is_starred": item_starred,
            "has_notes": item_notes,
        })

    if sort_key == "ctc_desc":
        results.sort(
            key=lambda item: (item["ctc_max_lpa"] is None, -(item["ctc_max_lpa"] or 0.0), -item["id"])
        )
    elif sort_key == "ctc_asc":
        results.sort(
            key=lambda item: (item["ctc_max_lpa"] is None, (item["ctc_max_lpa"] or 0.0), -item["id"])
        )
    elif sort_key == "base_desc":
        results.sort(
            key=lambda item: (item["base_lpa"] is None, -(item["base_lpa"] or 0.0), -item["id"])
        )
    else:
        results.sort(
            key=lambda item: (0 if item["source"] == "custom" else 1, -item["id"])
        )

    total_count = len(results)
    paged = results[offset : offset + limit]

    return {
        "total_count": total_count,
        "count": len(paged),
        "has_more": (offset + len(paged)) < total_count,
        "items": paged,
    }


@router.get("/{source}/{item_id}")
def get_proforma_detail(
    source: str,
    item_id: int,
    current_user: dict = Depends(get_current_user),
    db: psycopg.Connection = Depends(get_db),
):
    uid = current_user["id"]

    if source == "custom":
        row = db.execute(
            "SELECT * FROM custom_jds WHERE id = %s AND user_id = %s",
            (item_id, uid),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Custom JD not found")
        d = dict(row)
        skills = _parse_skills_json(d.get("skills_json")) or extract_skills(
            d["full_text"]
        )
        header = extract_header_fields({
            "package_info": d["package_info"],
            "clean_text": d["full_text"],
        })
        return {
            "source": "custom",
            "id": d["id"],
            "company_name": d["company_name"],
            "role": d["role"],
            "profile": d["source"],
            "profile_category": d.get("profile_category") or "Other",
            "sub_profile": d.get("sub_profile") or "General",
            "package_info": d["package_info"],
            "ctc": header["ctc"],
            "base_salary": header["base_salary"],
            "location": header["location"],
            "joining": header["joining"],
            "eligibility": "",
            "clean_text": d["full_text"],
            "drive_jd_text": "",
            "drive_urls": [],
            "skills": skills,
            "ctc_min_lpa": d.get("ctc_min_lpa"),
            "ctc_max_lpa": d.get("ctc_max_lpa"),
            "base_lpa": d.get("base_lpa"),
            "ctc_currency": d.get("ctc_currency"),
            "ctc_period": d.get("ctc_period"),
            "ctc_raw_short": d.get("ctc_raw_short"),
            "ctc_needs_review": bool(d.get("ctc_needs_review")),
            "location_tag": d.get("location_tag"),
            "min_cgpa": d.get("min_cgpa"),
            "role_tags": list(d.get("role_tags") or []),
            "status": "interested",
            "is_starred": False,
            "notes": "",
        }

    row = db.execute(
        """
        SELECT p.*,
               COALESCE(pi.profile_category, 'Other') AS profile_category,
               COALESCE(pi.sub_profile, 'General') AS sub_profile,
               pi.skills_json AS skills_json,
               pi.ctc_min_lpa, pi.ctc_max_lpa, pi.base_lpa, pi.ctc_currency,
               pi.ctc_period, pi.ctc_raw_short, pi.ctc_needs_review,
               pi.location_tag, pi.min_cgpa, pi.role_tags,
               COALESCE(t.status, 'unreviewed') AS status,
               COALESCE(t.is_starred, 0) AS is_starred,
               COALESCE(t.notes, '') AS notes
        FROM proformas p
        LEFT JOIN proforma_index pi ON p.id = pi.proforma_id
        LEFT JOIN user_tracking t ON p.id = t.proforma_id AND t.user_id = %s
        WHERE p.id = %s
        """,
        (uid, item_id),
    ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Proforma not found")

    d = dict(row)
    try:
        drive_urls = json.loads(d.get("drive_urls") or "[]")
    except json.JSONDecodeError:
        drive_urls = []

    skills = (
        _parse_skills_json(d.get("skills_json"))
        if d.get("skills_json") is not None
        else extract_skills(_combined_text(d))
    )
    header = extract_header_fields(d)

    return {
        "source": "ras",
        "id": d["id"],
        "company_name": d.get("company_name") or "",
        "role": d.get("role") or "",
        "profile": d.get("profile") or "",
        "profile_category": d["profile_category"],
        "sub_profile": d["sub_profile"],
        "package_info": d.get("package_info") or "",
        "ctc": header["ctc"],
        "base_salary": header["base_salary"],
        "location": header["location"],
        "joining": header["joining"],
        "eligibility": d.get("eligibility") or "",
        "clean_text": d.get("clean_text") or "",
        "drive_jd_text": d.get("drive_jd_text") or "",
        "drive_urls": drive_urls,
        "skills": skills,
        "ctc_min_lpa": d.get("ctc_min_lpa"),
        "ctc_max_lpa": d.get("ctc_max_lpa"),
        "base_lpa": d.get("base_lpa"),
        "ctc_currency": d.get("ctc_currency"),
        "ctc_period": d.get("ctc_period"),
        "ctc_raw_short": d.get("ctc_raw_short"),
        "ctc_needs_review": bool(d.get("ctc_needs_review")),
        "location_tag": d.get("location_tag"),
        "min_cgpa": d.get("min_cgpa"),
        "role_tags": list(d.get("role_tags") or []),
        "status": d["status"],
        "is_starred": bool(d["is_starred"]),
        "notes": d["notes"],
    }


@router.patch("/{proforma_id}/tracking")
def update_tracking(
    proforma_id: int,
    payload: TrackingUpdate,
    current_user: dict = Depends(get_current_user),
    db: psycopg.Connection = Depends(get_db),
):
    uid = current_user["id"]
    db.execute(
        """
        INSERT INTO user_tracking (user_id, proforma_id, status, is_starred, notes, updated_at)
        VALUES (%s, %s, %s, %s, %s, CURRENT_TIMESTAMP)
        ON CONFLICT(user_id, proforma_id) DO UPDATE SET
            status = EXCLUDED.status,
            is_starred = EXCLUDED.is_starred,
            notes = EXCLUDED.notes,
            updated_at = CURRENT_TIMESTAMP
        """,
        (uid, proforma_id, payload.status, int(payload.is_starred), payload.notes),
    )
    db.commit()
    return {"ok": True, "proforma_id": proforma_id}


@router.post("/custom")
def add_custom_jd(
    payload: CustomJDCreate,
    current_user: dict = Depends(get_current_user),
    db: psycopg.Connection = Depends(get_db),
):
    uid = current_user["id"]

    meta_lines = []
    if payload.location.strip() and payload.location.strip().lower() not in payload.full_text.lower():
        meta_lines.append(f"Location: {payload.location.strip()}")
    if payload.deadline.strip() and payload.deadline.strip().lower() not in payload.full_text.lower():
        meta_lines.append(f"Deadline: {payload.deadline.strip()}")
    if payload.required_skills:
        meta_lines.append("Required Skills: " + ", ".join(s.strip() for s in payload.required_skills if s.strip()))
    if payload.preferred_skills:
        meta_lines.append("Preferred Skills: " + ", ".join(s.strip() for s in payload.preferred_skills if s.strip()))

    enriched_text = (
        "\n".join(meta_lines) + "\n\n" + payload.full_text.strip()
        if meta_lines
        else payload.full_text.strip()
    )

    profile_cat, sub_prof = classify_profile("", payload.role, enriched_text)
    extracted = extract_skills(enriched_text)
    merged_skills = []
    seen_sk = set()
    for raw_sk in [*payload.required_skills, *payload.preferred_skills, *extracted]:
        cleaned = (raw_sk or "").strip()
        if not cleaned:
            continue
        k = cleaned.lower()
        if k not in seen_sk:
            seen_sk.add(k)
            merged_skills.append(cleaned)

    tags = parse_proforma_tags({
        "package_info": payload.package_info.strip(),
        "clean_text": enriched_text,
        "role": payload.role.strip(),
        "profile": (payload.source or "Other").strip(),
        "profile_category": profile_cat,
        "sub_profile": sub_prof,
    })

    row = db.execute(
        """
        INSERT INTO custom_jds (
            user_id, company_name, role, source, package_info, full_text,
            profile_category, sub_profile, skills_json,
            ctc_min_lpa, ctc_max_lpa, base_lpa, ctc_currency, ctc_period,
            ctc_raw_short, ctc_needs_review, location_tag, min_cgpa, role_tags
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        RETURNING id
        """,
        (
            uid,
            payload.company_name.strip(),
            payload.role.strip(),
            (payload.source or "Other").strip(),
            payload.package_info.strip(),
            enriched_text,
            profile_cat,
            sub_prof,
            json.dumps(merged_skills),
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
        ),
    ).fetchone()
    db.commit()

    jd_id = row["id"]
    indexed_chunks = 0
    rag_indexed = False
    rag_error = None
    try:
        indexed_chunks = index_custom_jd(
            db,
            {
                "id": jd_id,
                "user_id": uid,
                "company_name": payload.company_name.strip(),
                "role": payload.role.strip(),
                "source": (payload.source or "Other").strip(),
                "package_info": payload.package_info.strip(),
                "full_text": enriched_text,
                "profile_category": profile_cat,
                "sub_profile": sub_prof,
            },
        )
        rag_indexed = indexed_chunks > 0
    except Exception as exc:
        try:
            db.rollback()
        except Exception:
            pass
        rag_error = str(exc)

    return {
        "ok": True,
        "id": jd_id,
        "profile_category": profile_cat,
        "sub_profile": sub_prof,
        "skills": merged_skills,
        "ctc_min_lpa": tags["ctc_min_lpa"],
        "ctc_max_lpa": tags["ctc_max_lpa"],
        "base_lpa": tags["base_lpa"],
        "ctc_currency": tags["ctc_currency"],
        "ctc_period": tags["ctc_period"],
        "ctc_raw_short": tags["ctc_raw_short"],
        "ctc_needs_review": bool(tags["ctc_needs_review"]),
        "location_tag": tags["location_tag"],
        "min_cgpa": tags["min_cgpa"],
        "role_tags": list(tags["role_tags"] or []),
        "rag_indexed": rag_indexed,
        "indexed_chunks": indexed_chunks,
        "rag_error": rag_error,
    }