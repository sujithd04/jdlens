"""Skills Learning Queue router (per-user isolated, backed by Neon Postgres)."""

from __future__ import annotations

import json
from collections import Counter
from typing import Optional, Union
import psycopg
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from ..auth import require_authenticated_user
from ..db import get_db
from ..rate_limit import enforce_ip_rate_limit
from ..services.skills import CANONICAL_SKILL_MAP, RAW_SKILL_CATALOG
from .proformas import _get_ras_list_cache

router = APIRouter(prefix="/api/learning-queue", tags=["Learning Queue"])

_CATALOG_SKILLS = {
    skill: skill for group in RAW_SKILL_CATALOG.values() for skill in group
}
_CATALOG_SKILLS_LOWER = {k.lower(): k for k in _CATALOG_SKILLS}

_ALLOWED_STATUSES = frozenset({"to_learn", "learning", "done"})
_ALLOWED_PRIORITIES = frozenset({"high", "medium", "low"})


class LearningQueueCreate(BaseModel):
    skill_name: str
    priority: str = "medium"
    notes: str = ""
    source_proforma_id: Optional[int] = None
    role_tag: Optional[str] = "General"
    position: Optional[Union[str, int]] = "bottom"


class LearningQueueUpdate(BaseModel):
    status: Optional[str] = None
    priority: Optional[str] = None
    notes: Optional[str] = None
    role_tag: Optional[str] = None
    sort_order: Optional[int] = None


class ReorderItem(BaseModel):
    id: int
    role_tag: str
    sort_order: int


class LearningQueueReorderRequest(BaseModel):
    items: list[ReorderItem]


class LearningQueueDemandRequest(BaseModel):
    skills: list[str]
    starred_ids: list[int] = []


def _clean_role_tag(raw: Optional[str]) -> str:
    cleaned = " ".join((raw or "").strip().split())[:40]
    return cleaned or "General"


def _canonicalize_if_known(raw_name: str) -> tuple[str, bool]:
    cleaned = " ".join((raw_name or "").strip().split())
    if not cleaned:
        return "", False
    low = cleaned.lower()
    if low in CANONICAL_SKILL_MAP:
        canon = CANONICAL_SKILL_MAP[low]
        return canon, True
    if low in _CATALOG_SKILLS_LOWER:
        canon = _CATALOG_SKILLS_LOWER[low]
        return canon, True
    return cleaned, False


def _parse_skills_json(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        data = json.loads(raw)
        return data if isinstance(data, list) else []
    except json.JSONDecodeError:
        return []


def _compute_demand_counts(
    db: psycopg.Connection, user_id: int
) -> tuple[Counter[str], Counter[str]]:
    """Computes live asked_by_count and user starred_demand_count by lowercase skill."""
    starred_ids = {
        r["proforma_id"]
        for r in db.execute(
            "SELECT proforma_id FROM user_tracking WHERE user_id = %s AND is_starred = 1",
            (user_id,),
        ).fetchall()
    }
    asked_counts: Counter[str] = Counter()
    starred_counts: Counter[str] = Counter()

    rows = db.execute(
        "SELECT proforma_id, skills_json FROM proforma_index"
    ).fetchall()
    for row in rows:
        pid = row["proforma_id"]
        is_starred = pid in starred_ids
        seen_lower: set[str] = set()
        for sk in _parse_skills_json(row["skills_json"]):
            low = str(sk).strip().lower()
            if not low or low in seen_lower:
                continue
            seen_lower.add(low)
            asked_counts[low] += 1
            if is_starred:
                starred_counts[low] += 1

    return asked_counts, starred_counts


def _serialize_item(
    row: dict,
    asked_counts: Counter[str],
    starred_counts: Counter[str],
) -> dict:
    skill = row["skill_name"]
    low = skill.strip().lower()
    _, is_canonical = _canonicalize_if_known(skill)
    return {
        "id": row["id"],
        "skill_name": skill,
        "status": row["status"],
        "priority": row["priority"],
        "notes": row["notes"] or "",
        "role_tag": row.get("role_tag") or "General",
        "sort_order": int(row.get("sort_order") or 0),
        "source_proforma_id": row["source_proforma_id"],
        "asked_by_count": asked_counts.get(low, 0),
        "starred_demand_count": starred_counts.get(low, 0),
        "is_canonical": is_canonical,
        "created_at": row["created_at"].isoformat() if row.get("created_at") else None,
        "updated_at": row["updated_at"].isoformat() if row.get("updated_at") else None,
    }


def _fetch_ordered_items(db: psycopg.Connection, user_id: int) -> list[dict]:
    rows = db.execute(
        """
        SELECT id, user_id, skill_name, status, priority, notes,
               role_tag, sort_order, source_proforma_id, created_at, updated_at
        FROM user_learning_queue
        WHERE user_id = %s
        ORDER BY role_tag ASC, sort_order ASC, id ASC
        """,
        (user_id,),
    ).fetchall()
    asked_counts, starred_counts = _compute_demand_counts(db, user_id)
    return [_serialize_item(dict(r), asked_counts, starred_counts) for r in rows]


@router.post("/demand")
def compute_learning_queue_demand(
    payload: LearningQueueDemandRequest,
    _: None = Depends(enforce_ip_rate_limit),
):
    raw_skills = (payload.skills or [])[:100]
    starred_set = {int(pid) for pid in (payload.starred_ids or []) if pid is not None}

    asked_counts: Counter[str] = Counter()
    starred_counts: Counter[str] = Counter()
    for item in _get_ras_list_cache():
        is_starred = int(item["id"]) in starred_set
        seen_lower: set[str] = set()
        for sk in item.get("skills") or []:
            canon, _ = _canonicalize_if_known(str(sk))
            low = canon.lower()
            if not low or low in seen_lower:
                continue
            seen_lower.add(low)
            asked_counts[low] += 1
            if is_starred:
                starred_counts[low] += 1

    demand: dict[str, dict[str, int]] = {}
    for raw in raw_skills:
        canon, _ = _canonicalize_if_known(str(raw))
        low = canon.lower()
        demand[raw] = {
            "asked_by_count": asked_counts.get(low, 0),
            "starred_demand_count": starred_counts.get(low, 0),
        }
    return {"demand": demand}


@router.get("")
def list_learning_queue(
    current_user: dict = Depends(require_authenticated_user),
    db: psycopg.Connection = Depends(get_db),
):
    uid = current_user["id"]
    items = _fetch_ordered_items(db, uid)
    return {"items": items, "count": len(items)}


@router.post("")
def add_learning_queue_item(
    payload: LearningQueueCreate,
    current_user: dict = Depends(require_authenticated_user),
    db: psycopg.Connection = Depends(get_db),
):
    uid = current_user["id"]
    skill_name, _ = _canonicalize_if_known(payload.skill_name)
    if not skill_name:
        raise HTTPException(status_code=400, detail="skill_name is required")

    priority = (payload.priority or "medium").strip().lower()
    if priority not in _ALLOWED_PRIORITIES:
        priority = "medium"

    role_tag = _clean_role_tag(payload.role_tag)

    existing = db.execute(
        """
        SELECT id, user_id, skill_name, status, priority, notes,
               role_tag, sort_order, source_proforma_id, created_at, updated_at
        FROM user_learning_queue
        WHERE user_id = %s AND LOWER(skill_name) = LOWER(%s)
        """,
        (uid, skill_name),
    ).fetchone()

    if existing:
        asked_counts, starred_counts = _compute_demand_counts(db, uid)
        return {
            "item": _serialize_item(dict(existing), asked_counts, starred_counts),
            "already_exists": True,
        }

    group_rows = db.execute(
        """
        SELECT id FROM user_learning_queue
        WHERE user_id = %s AND role_tag = %s
        ORDER BY sort_order ASC, id ASC
        """,
        (uid, role_tag),
    ).fetchall()
    group_ids = [r["id"] for r in group_rows]

    pos_raw = payload.position
    if isinstance(pos_raw, int):
        target_idx = max(0, min(pos_raw, len(group_ids)))
    elif isinstance(pos_raw, str):
        p = pos_raw.strip().lower()
        if p == "top":
            target_idx = 0
        elif p in ("bottom", ""):
            target_idx = len(group_ids)
        else:
            try:
                target_idx = max(0, min(int(p), len(group_ids)))
            except ValueError:
                target_idx = len(group_ids)
    else:
        target_idx = len(group_ids)

    # Shift existing items in this role_tag group so sort_order stays contiguous
    for idx, gid in enumerate(group_ids):
        new_order = idx if idx < target_idx else idx + 1
        db.execute(
            "UPDATE user_learning_queue SET sort_order = %s WHERE id = %s AND user_id = %s",
            (new_order, gid, uid),
        )

    inserted = db.execute(
        """
        INSERT INTO user_learning_queue (
            user_id, skill_name, status, priority, notes, role_tag, sort_order, source_proforma_id
        )
        VALUES (%s, %s, 'to_learn', %s, %s, %s, %s, %s)
        RETURNING id, user_id, skill_name, status, priority, notes,
                  role_tag, sort_order, source_proforma_id, created_at, updated_at
        """,
        (
            uid,
            skill_name,
            priority,
            (payload.notes or "").strip(),
            role_tag,
            target_idx,
            payload.source_proforma_id,
        ),
    ).fetchone()
    db.commit()

    asked_counts, starred_counts = _compute_demand_counts(db, uid)
    return {
        "item": _serialize_item(dict(inserted), asked_counts, starred_counts),
        "already_exists": False,
    }


@router.post("/reorder")
def reorder_learning_queue(
    payload: LearningQueueReorderRequest,
    current_user: dict = Depends(require_authenticated_user),
    db: psycopg.Connection = Depends(get_db),
):
    uid = current_user["id"]
    if payload.items:
        with db.cursor() as cur:
            cur.executemany(
                """
                UPDATE user_learning_queue
                SET role_tag = %s, sort_order = %s, updated_at = NOW()
                WHERE id = %s AND user_id = %s
                """,
                [
                    (_clean_role_tag(it.role_tag), int(it.sort_order), int(it.id), uid)
                    for it in payload.items
                ],
            )
    db.commit()
    items = _fetch_ordered_items(db, uid)
    return {"ok": True, "items": items}


@router.patch("/{item_id}")
def update_learning_queue_item(
    item_id: int,
    payload: LearningQueueUpdate,
    current_user: dict = Depends(require_authenticated_user),
    db: psycopg.Connection = Depends(get_db),
):
    uid = current_user["id"]
    current = db.execute(
        "SELECT id, role_tag FROM user_learning_queue WHERE id = %s AND user_id = %s",
        (item_id, uid),
    ).fetchone()
    if not current:
        raise HTTPException(status_code=404, detail="Learning queue item not found")

    updates: list[str] = ["updated_at = NOW()"]
    params: list = []

    if payload.status is not None:
        st = payload.status.strip().lower()
        if st not in _ALLOWED_STATUSES:
            raise HTTPException(status_code=400, detail="Invalid status")
        updates.append("status = %s")
        params.append(st)

    if payload.priority is not None:
        pr = payload.priority.strip().lower()
        if pr not in _ALLOWED_PRIORITIES:
            raise HTTPException(status_code=400, detail="Invalid priority")
        updates.append("priority = %s")
        params.append(pr)

    if payload.notes is not None:
        updates.append("notes = %s")
        params.append(payload.notes)

    new_role_tag: Optional[str] = None
    if payload.role_tag is not None:
        new_role_tag = _clean_role_tag(payload.role_tag)
        updates.append("role_tag = %s")
        params.append(new_role_tag)

    if payload.sort_order is not None:
        updates.append("sort_order = %s")
        params.append(int(payload.sort_order))
    elif new_role_tag is not None and new_role_tag != (current["role_tag"] or "General"):
        max_row = db.execute(
            "SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM user_learning_queue WHERE user_id = %s AND role_tag = %s",
            (uid, new_role_tag),
        ).fetchone()
        updates.append("sort_order = %s")
        params.append(int(max_row["next_order"]) if max_row else 0)

    params.extend([item_id, uid])
    updated = db.execute(
        f"""
        UPDATE user_learning_queue
        SET {', '.join(updates)}
        WHERE id = %s AND user_id = %s
        RETURNING id, user_id, skill_name, status, priority, notes,
                  role_tag, sort_order, source_proforma_id, created_at, updated_at
        """,
        params,
    ).fetchone()
    if not updated:
        raise HTTPException(status_code=404, detail="Learning queue item not found")
    db.commit()

    asked_counts, starred_counts = _compute_demand_counts(db, uid)
    return {"item": _serialize_item(dict(updated), asked_counts, starred_counts)}


@router.delete("/{item_id}")
def delete_learning_queue_item(
    item_id: int,
    current_user: dict = Depends(require_authenticated_user),
    db: psycopg.Connection = Depends(get_db),
):
    uid = current_user["id"]
    deleted = db.execute(
        "DELETE FROM user_learning_queue WHERE id = %s AND user_id = %s RETURNING id",
        (item_id, uid),
    ).fetchone()
    if not deleted:
        raise HTTPException(status_code=404, detail="Learning queue item not found")
    db.commit()
    return {"ok": True, "id": item_id}


@router.post("/{item_id}/promote")
def promote_learning_queue_item(
    item_id: int,
    current_user: dict = Depends(require_authenticated_user),
    db: psycopg.Connection = Depends(get_db),
):
    uid = current_user["id"]
    updated = db.execute(
        """
        UPDATE user_learning_queue
        SET status = 'done', updated_at = NOW()
        WHERE id = %s AND user_id = %s
        RETURNING id, user_id, skill_name, status, priority, notes,
                  role_tag, sort_order, source_proforma_id, created_at, updated_at
        """,
        (item_id, uid),
    ).fetchone()
    if not updated:
        raise HTTPException(status_code=404, detail="Learning queue item not found")

    canon_skill, is_canonical = _canonicalize_if_known(updated["skill_name"])
    if is_canonical:
        db.execute(
            """
            INSERT INTO user_skills (user_id, skill_name, known)
            VALUES (%s, %s, 1)
            ON CONFLICT(user_id, skill_name) DO UPDATE SET known = 1
            """,
            (uid, canon_skill),
        )

    db.commit()
    asked_counts, starred_counts = _compute_demand_counts(db, uid)
    return {
        "item": _serialize_item(dict(updated), asked_counts, starred_counts),
        "added_to_known": is_canonical,
        "canonical_skill": canon_skill if is_canonical else None,
    }
