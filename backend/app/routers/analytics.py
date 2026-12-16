import json
from collections import Counter, defaultdict
import psycopg
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from ..auth import get_current_user
from ..db import db_connection, get_db
from ..services.skills import (
    CANONICAL_SKILL_MAP,
    RAW_SKILL_CATALOG,
    compute_skill_combos,
)

router = APIRouter(prefix="/api/analytics", tags=["Analytics"])

_ALL_SKILLS_SORTED = sorted(
    {skill for group in RAW_SKILL_CATALOG.values() for skill in group}
)
_RAS_RECORDS_CACHE: list[tuple[str, str, list[str]]] | None = None
_RAS_PROFILE_COUNTS_CACHE: list[dict] | None = None
_RAS_FILTER_CACHE: dict[tuple[str, str], tuple[int, list[dict], list[dict]]] = {}


class SkillToggle(BaseModel):
    skill_name: str
    known: bool


class CustomComboRequest(BaseModel):
    skills: list[str]
    profile: str = "All"
    sub_profile: str = "All"


class BulkSkillSync(BaseModel):
    skills: list[str]
    mode: str = "add"


def _normalize_skill_list(raw_skills: list[str]) -> list[str]:
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in raw_skills:
        s = (raw or "").strip()
        if not s:
            continue
        canonical = CANONICAL_SKILL_MAP.get(s.lower(), s)
        if canonical not in seen:
            seen.add(canonical)
            cleaned.append(canonical)
    return cleaned


def _parse_skills_json(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        data = json.loads(raw)
        return data if isinstance(data, list) else []
    except json.JSONDecodeError:
        return []


def _get_ras_cache():
    global _RAS_RECORDS_CACHE, _RAS_PROFILE_COUNTS_CACHE
    if _RAS_RECORDS_CACHE is not None and _RAS_PROFILE_COUNTS_CACHE is not None:
        return _RAS_RECORDS_CACHE, _RAS_PROFILE_COUNTS_CACHE

    with db_connection() as db:
        ras_rows = db.execute("""
            SELECT profile_category, sub_profile, skills_json
            FROM proforma_index
        """).fetchall()

    records: list[tuple[str, str, list[str]]] = []
    cat_counts: Counter = Counter()
    sub_counts: dict[str, Counter] = defaultdict(Counter)

    for row in ras_rows:
        cat = row["profile_category"] or "Other"
        sub = row["sub_profile"] or "General"
        unique_skills = sorted(set(_parse_skills_json(row["skills_json"])))
        records.append((cat, sub, unique_skills))
        cat_counts[cat] += 1
        sub_counts[cat][sub] += 1

    profile_counts = [
        {
            "category": cat,
            "count": count,
            "sub_profiles": [
                {"name": sub_name, "count": sub_cnt}
                for sub_name, sub_cnt in sorted(
                    sub_counts[cat].items(), key=lambda x: (-x[1], x[0])
                )
            ],
        }
        for cat, count in sorted(cat_counts.items(), key=lambda x: (-x[1], x[0]))
    ]

    if records:
        _RAS_RECORDS_CACHE = records
        _RAS_PROFILE_COUNTS_CACHE = profile_counts
    return records, profile_counts


@router.get("/summary")
def get_analytics_summary(
    profile: str = Query(default="All"),
    sub_profile: str = Query(default="All"),
    current_user: dict = Depends(get_current_user),
):
    uid = current_user["id"]
    ras_records, ras_profile_counts = _get_ras_cache()

    custom_rows = []
    known_skills: set[str] = set()
    if uid != 0:
        with db_connection() as db:
            custom_rows = db.execute(
                """
                SELECT profile_category, sub_profile, skills_json
                FROM custom_jds
                WHERE user_id = %s
                """,
                (uid,),
            ).fetchall()

            known_rows = db.execute(
                "SELECT skill_name FROM user_skills WHERE user_id = %s AND known = 1",
                (uid,),
            ).fetchall()
            known_skills = {r["skill_name"] for r in known_rows}

    profile_filter = (profile or "All").strip()
    sub_filter = (sub_profile or "All").strip()
    filter_by_profile = bool(profile_filter and profile_filter.lower() != "all")
    filter_by_sub = bool(sub_filter and sub_filter.lower() != "all")

    if not custom_rows:
        cache_key = (
            profile_filter if filter_by_profile else "All",
            sub_filter if filter_by_sub else "All",
        )
        cached = _RAS_FILTER_CACHE.get(cache_key)
        if cached is None:
            filtered_skill_lists: list[list[str]] = []
            skill_freq: Counter = Counter()
            for cat, sub, unique_skills in ras_records:
                if filter_by_profile and cat != profile_filter:
                    continue
                if filter_by_sub and sub != sub_filter:
                    continue
                filtered_skill_lists.append(unique_skills)
                for s in unique_skills:
                    skill_freq[s] += 1

            filtered_count = len(filtered_skill_lists)
            base_top_20 = [
                {
                    "name": name,
                    "count": cnt,
                    "pct": round((cnt / filtered_count) * 100, 1)
                    if filtered_count
                    else 0.0,
                }
                for name, cnt in skill_freq.most_common(20)
            ]
            top_20_combos = compute_skill_combos(filtered_skill_lists, limit=20)
            cached = (filtered_count, base_top_20, top_20_combos)
            if ras_records:
                _RAS_FILTER_CACHE[cache_key] = cached

        filtered_count, base_top_20, top_20_combos = cached
        top_20_skills = [
            {**item, "known": item["name"] in known_skills} for item in base_top_20
        ]
        total_weight = sum(item["count"] for item in top_20_skills)
        known_weight = sum(item["count"] for item in top_20_skills if item["known"])
        readiness_pct = (
            round((known_weight / total_weight) * 100, 1) if total_weight else 0.0
        )

        return {
            "profile_counts": ras_profile_counts,
            "total_proformas": len(ras_records),
            "filtered_count": filtered_count,
            "top_20_skills": top_20_skills,
            "top_20_combos": top_20_combos,
            "all_known_skills": sorted(known_skills),
            "readiness_pct": readiness_pct,
        }

    all_records: list[tuple[str, str, list[str]]] = list(ras_records)
    for row in custom_rows:
        cat = row["profile_category"] or "Other"
        sub = row["sub_profile"] or "General"
        unique_skills = sorted(set(_parse_skills_json(row["skills_json"])))
        all_records.append((cat, sub, unique_skills))

    cat_counts: Counter = Counter()
    sub_counts: dict[str, Counter] = defaultdict(Counter)
    filtered_skill_lists = []
    skill_freq = Counter()

    for cat, sub, unique_skills in all_records:
        cat_counts[cat] += 1
        sub_counts[cat][sub] += 1
        if filter_by_profile and cat != profile_filter:
            continue
        if filter_by_sub and sub != sub_filter:
            continue
        filtered_skill_lists.append(unique_skills)
        for s in unique_skills:
            skill_freq[s] += 1

    profile_counts = [
        {
            "category": cat,
            "count": count,
            "sub_profiles": [
                {"name": sub_name, "count": sub_cnt}
                for sub_name, sub_cnt in sorted(
                    sub_counts[cat].items(), key=lambda x: (-x[1], x[0])
                )
            ],
        }
        for cat, count in sorted(cat_counts.items(), key=lambda x: (-x[1], x[0]))
    ]

    filtered_count = len(filtered_skill_lists)
    top_20_skills = [
        {
            "name": name,
            "count": cnt,
            "pct": round((cnt / filtered_count) * 100, 1) if filtered_count else 0.0,
            "known": name in known_skills,
        }
        for name, cnt in skill_freq.most_common(20)
    ]
    top_20_combos = compute_skill_combos(filtered_skill_lists, limit=20)
    total_weight = sum(item["count"] for item in top_20_skills)
    known_weight = sum(item["count"] for item in top_20_skills if item["known"])
    readiness_pct = (
        round((known_weight / total_weight) * 100, 1) if total_weight else 0.0
    )

    return {
        "profile_counts": profile_counts,
        "total_proformas": len(all_records),
        "filtered_count": filtered_count,
        "top_20_skills": top_20_skills,
        "top_20_combos": top_20_combos,
        "all_known_skills": sorted(known_skills),
        "readiness_pct": readiness_pct,
    }


@router.post("/user-skills")
def toggle_user_skill(
    payload: SkillToggle,
    current_user: dict = Depends(get_current_user),
    db: psycopg.Connection = Depends(get_db),
):
    uid = current_user["id"]
    db.execute(
        """
        INSERT INTO user_skills (user_id, skill_name, known)
        VALUES (%s, %s, %s)
        ON CONFLICT(user_id, skill_name) DO UPDATE SET known = EXCLUDED.known
        """,
        (uid, payload.skill_name, int(payload.known)),
    )
    db.commit()
    return {"ok": True, "skill_name": payload.skill_name, "known": payload.known}


@router.get("/all-skills")
def get_all_skills(_current_user: dict = Depends(get_current_user)):
    return {"skills": _ALL_SKILLS_SORTED}


@router.post("/custom-combo")
def compute_custom_combo(
    payload: CustomComboRequest,
    current_user: dict = Depends(get_current_user),
):
    uid = current_user["id"]
    cleaned_skills = _normalize_skill_list(payload.skills)
    ras_records, _ = _get_ras_cache()

    profile_filter = (payload.profile or "All").strip()
    sub_filter = (payload.sub_profile or "All").strip()
    filter_by_profile = bool(profile_filter and profile_filter.lower() != "all")
    filter_by_sub = bool(sub_filter and sub_filter.lower() != "all")

    custom_rows = []
    if uid != 0:
        custom_where = ["user_id = %s"]
        custom_params: list = [uid]
        if filter_by_profile:
            custom_where.append("COALESCE(profile_category, 'Other') = %s")
            custom_params.append(profile_filter)
        if filter_by_sub:
            custom_where.append("COALESCE(sub_profile, 'General') = %s")
            custom_params.append(sub_filter)
        with db_connection() as db:
            custom_rows = db.execute(
                f"SELECT skills_json FROM custom_jds WHERE {' AND '.join(custom_where)}",
                custom_params,
            ).fetchall()

    required_set = set(cleaned_skills)
    total_filtered = 0
    count = 0

    for cat, sub, unique_skills in ras_records:
        if filter_by_profile and cat != profile_filter:
            continue
        if filter_by_sub and sub != sub_filter:
            continue
        total_filtered += 1
        if required_set and required_set.issubset(unique_skills):
            count += 1

    for row in custom_rows:
        total_filtered += 1
        if required_set and required_set.issubset(_parse_skills_json(row["skills_json"])):
            count += 1

    pct = round((count / total_filtered) * 100, 1) if total_filtered else 0.0
    return {
        "skills": cleaned_skills,
        "pair_label": " + ".join(cleaned_skills),
        "count": count,
        "total_filtered": total_filtered,
        "pct": pct,
    }


@router.post("/user-skills/bulk")
def sync_user_skills_bulk(
    payload: BulkSkillSync,
    current_user: dict = Depends(get_current_user),
    db: psycopg.Connection = Depends(get_db),
):
    uid = current_user["id"]
    mode = (payload.mode or "add").strip().lower()
    if mode not in {"add", "replace"}:
        raise HTTPException(
            status_code=400, detail="Invalid mode; expected 'add' or 'replace'"
        )

    normalized_skills = _normalize_skill_list(payload.skills)

    if mode == "replace":
        db.execute("DELETE FROM user_skills WHERE user_id = %s", (uid,))

    if normalized_skills:
        with db.cursor() as cur:
            cur.executemany(
                """
                INSERT INTO user_skills (user_id, skill_name, known)
                VALUES (%s, %s, 1)
                ON CONFLICT(user_id, skill_name) DO UPDATE SET known = 1
                """,
                [(uid, s) for s in normalized_skills],
            )

    db.commit()

    known_rows = db.execute(
        "SELECT skill_name FROM user_skills WHERE user_id = %s AND known = 1",
        (uid,),
    ).fetchall()
    return {
        "ok": True,
        "all_known_skills": sorted(r["skill_name"] for r in known_rows),
    }