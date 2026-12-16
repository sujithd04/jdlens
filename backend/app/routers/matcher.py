import json
import psycopg
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from ..auth import get_current_user
from ..db import get_db
from ..rate_limit import enforce_ip_rate_limit
from ..services.skills import (
    CANONICAL_SKILL_MAP,
    extract_skills_from_user_input,
    find_skill_snippet,
)

router = APIRouter(prefix="/api/matcher", tags=["Matcher"])


class ExtractTextRequest(BaseModel):
    text: str


class MatchCheckRequest(BaseModel):
    user_skills: list[str]
    source: str = "ras"
    item_id: int


class MatchRankRequest(BaseModel):
    user_skills: list[str]
    profile: str = "All"
    sub_profile: str = "All"
    starred_only: bool = False
    limit: int = Field(default=50, ge=1, le=500)


def _normalize_user_skills(skills: list[str]) -> set[str]:
    normalized = set()
    for raw in skills:
        cleaned = (raw or "").strip()
        if not cleaned:
            continue
        normalized.add(CANONICAL_SKILL_MAP.get(cleaned.lower(), cleaned))
    return normalized


def _parse_skills_json(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        data = json.loads(raw)
        return data if isinstance(data, list) else []
    except json.JSONDecodeError:
        return []


def _score_skills(
    required_skills: list[str], user_set: set[str]
) -> tuple[float, list[str], list[str]]:
    unique_req = sorted(set(required_skills))
    matched = [s for s in unique_req if s in user_set]
    missing = [s for s in unique_req if s not in user_set]
    total = len(unique_req)
    match_pct = round((len(matched) / total) * 100, 1) if total else 0.0
    return match_pct, matched, missing


@router.post("/extract-from-text")
def extract_from_text(
    payload: ExtractTextRequest,
    _rate: None = Depends(enforce_ip_rate_limit),
    _current_user: dict = Depends(get_current_user),
):
    if len(payload.text or "") > 50_000:
        raise HTTPException(
            status_code=400,
            detail="Resume/skill text exceeds maximum length of 50,000 characters.",
        )
    return {"detected_skills": extract_skills_from_user_input(payload.text)}


@router.post("/check")
def check_match(
    payload: MatchCheckRequest,
    current_user: dict = Depends(get_current_user),
    db: psycopg.Connection = Depends(get_db),
):
    uid = current_user["id"]
    visitor_id = current_user["visitor_id"]
    source = (payload.source or "").strip().lower()
    if source not in {"ras", "custom"}:
        raise HTTPException(
            status_code=400, detail="Invalid source; expected 'ras' or 'custom'"
        )

    if source == "custom":
        row = db.execute(
            """
            SELECT id, company_name, role, full_text,
                   COALESCE(profile_category, 'Other') AS profile_category,
                   COALESCE(sub_profile, 'General') AS sub_profile,
                   skills_json
            FROM custom_jds
            WHERE id = %s AND user_id = %s AND visitor_id = %s
            """,
            (payload.item_id, uid, visitor_id),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Custom JD not found")
        full_text = row["full_text"] or ""
    else:
        row = db.execute(
            """
            SELECT p.id, p.company_name, p.role, p.clean_text, p.drive_jd_text,
                   COALESCE(pi.profile_category, 'Other') AS profile_category,
                   COALESCE(pi.sub_profile, 'General') AS sub_profile,
                   pi.skills_json
            FROM proformas p
            LEFT JOIN proforma_index pi ON p.id = pi.proforma_id
            WHERE p.id = %s
            """,
            (payload.item_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Proforma not found")
        full_text = f"{row['clean_text'] or ''}\n\n{row['drive_jd_text'] or ''}".strip()

    required_skills = (
        _parse_skills_json(row["skills_json"])
        if row["skills_json"] is not None
        else extract_skills_from_user_input(full_text)
    )
    user_set = _normalize_user_skills(payload.user_skills)
    match_pct, matched_skills, missing_skills = _score_skills(required_skills, user_set)
    total_req = len(set(required_skills))

    gap_snippets = {
        skill: find_skill_snippet(full_text, skill, max_len=220)
        for skill in missing_skills
    }

    return {
        "source": source,
        "item_id": row["id"],
        "company_name": row["company_name"] or "",
        "role": row["role"] or "",
        "profile_category": row["profile_category"],
        "sub_profile": row["sub_profile"],
        "is_scored": total_req > 0,
        "match_pct": match_pct,
        "matched_skills": matched_skills,
        "missing_skills": missing_skills,
        "total_required": total_req,
        "gap_snippets": gap_snippets,
    }


@router.post("/rank")
def rank_proformas(
    payload: MatchRankRequest,
    current_user: dict = Depends(get_current_user),
    db: psycopg.Connection = Depends(get_db),
):
    uid = current_user["id"]
    visitor_id = current_user["visitor_id"]
    user_set = _normalize_user_skills(payload.user_skills)
    profile_filter = (payload.profile or "All").strip()
    sub_filter = (payload.sub_profile or "All").strip()
    has_profile_filter = bool(profile_filter and profile_filter.lower() != "all")
    has_sub_filter = bool(sub_filter and sub_filter.lower() != "all")

    ras_where = []
    ras_params: list = [uid, visitor_id]
    if has_profile_filter:
        ras_where.append("COALESCE(pi.profile_category, 'Other') = %s")
        ras_params.append(profile_filter)
    if has_sub_filter:
        ras_where.append("COALESCE(pi.sub_profile, 'General') = %s")
        ras_params.append(sub_filter)
    if payload.starred_only:
        ras_where.append("COALESCE(t.is_starred, 0) = 1")

    ras_sql = """
        SELECT p.id, p.company_name, p.role, p.profile, p.package_info,
               COALESCE(pi.profile_category, 'Other') AS profile_category,
               COALESCE(pi.sub_profile, 'General') AS sub_profile,
               COALESCE(pi.skills_json, '[]') AS skills_json,
               COALESCE(t.is_starred, 0) AS is_starred
        FROM proformas p
        LEFT JOIN proforma_index pi ON p.id = pi.proforma_id
        LEFT JOIN user_tracking t ON p.id = t.proforma_id AND t.user_id = %s AND t.visitor_id = %s
    """
    if ras_where:
        ras_sql += " WHERE " + " AND ".join(ras_where)

    custom_rows = []
    if not payload.starred_only and uid != 0:
        custom_where = ["user_id = %s", "visitor_id = %s"]
        custom_params: list = [uid, visitor_id]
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
                   COALESCE(skills_json, '[]') AS skills_json
            FROM custom_jds
            WHERE {' AND '.join(custom_where)}
        """
        custom_rows = db.execute(custom_sql, custom_params).fetchall()

    candidates = []
    for source_name, rows in (
        ("ras", db.execute(ras_sql, ras_params).fetchall()),
        ("custom", custom_rows),
    ):
        for r in rows:
            req_skills = _parse_skills_json(r["skills_json"])
            match_pct, matched, missing = _score_skills(req_skills, user_set)
            total_req = len(set(req_skills))
            candidates.append({
                "source": source_name,
                "id": r["id"],
                "company_name": r["company_name"] or "",
                "role": r["role"] or "",
                "profile": r["profile"] if source_name == "ras" else (r["source"] or "custom"),
                "profile_category": r["profile_category"],
                "sub_profile": r["sub_profile"],
                "package_info": r["package_info"] or "",
                "is_starred": bool(r["is_starred"]) if source_name == "ras" else False,
                "is_scored": total_req > 0,
                "match_pct": match_pct,
                "total_required": total_req,
                "matched_count": len(matched),
                "missing_count": len(missing),
                "matched_skills": matched,
                "missing_skills": missing,
            })

    candidates.sort(
        key=lambda item: (
            0 if item["total_required"] > 0 else 1,
            -item["match_pct"],
            -item["matched_count"],
            item["missing_count"],
            -item["id"],
        )
    )

    ranked = candidates[: payload.limit]
    return {
        "total_considered": len(candidates),
        "count": len(ranked),
        "items": ranked,
    }