"""Multi-resume storage & 1-page PDF Technical Skills extractor router."""

from __future__ import annotations

import json
import os
import psycopg
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from ..auth import require_authenticated_user
from ..db import get_db
from ..rate_limit import enforce_ip_rate_limit
from ..services.resume_parser import MAX_RESUME_BYTES, parse_resume_pdf

router = APIRouter(prefix="/api/resumes", tags=["Resumes"])
public_router = APIRouter(prefix="/api/public", tags=["Public"])

MAX_RESUMES_PER_USER = 5


def _parse_skills_json(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        data = json.loads(raw)
        return data if isinstance(data, list) else []
    except json.JSONDecodeError:
        return []


def _serialize_resume(row: dict) -> dict:
    return {
        "id": row["id"],
        "label": row["label"] or "",
        "filename": row["filename"] or "",
        "page_count": row["page_count"],
        "tech_skills_text": row["tech_skills_text"] or "",
        "extracted_skills": _parse_skills_json(row.get("extracted_skills_json")),
        "is_active": bool(row["is_active"]),
        "created_at": row["created_at"].isoformat() if row.get("created_at") else None,
        "updated_at": row["updated_at"].isoformat() if row.get("updated_at") else None,
    }


@router.get("")
def list_resumes(
    current_user: dict = Depends(require_authenticated_user),
    db: psycopg.Connection = Depends(get_db),
):
    uid = current_user["id"]
    rows = db.execute(
        """
        SELECT id, label, filename, page_count, tech_skills_text,
               extracted_skills_json, is_active, created_at, updated_at
        FROM user_resumes
        WHERE user_id = %s
        ORDER BY is_active DESC, updated_at DESC, id DESC
        """,
        (uid,),
    ).fetchall()
    items = [_serialize_resume(dict(r)) for r in rows]
    return {
        "items": items,
        "count": len(items),
        "max_allowed": MAX_RESUMES_PER_USER,
    }


@router.post("/upload")
async def upload_resume(
    file: UploadFile = File(...),
    label: str = Form(default=""),
    current_user: dict = Depends(require_authenticated_user),
    db: psycopg.Connection = Depends(get_db),
):
    uid = current_user["id"]
    safe_filename = os.path.basename((file.filename or "resume.pdf").strip()) or "resume.pdf"
    if not safe_filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only .pdf files are supported.")

    count_row = db.execute(
        "SELECT COUNT(*) AS cnt FROM user_resumes WHERE user_id = %s",
        (uid,),
    ).fetchone()
    db.commit()
    existing_count = int(count_row["cnt"]) if count_row else 0
    if existing_count >= MAX_RESUMES_PER_USER:
        raise HTTPException(
            status_code=409,
            detail=f"Maximum {MAX_RESUMES_PER_USER} resumes allowed. Delete one before uploading.",
        )

    pdf_bytes = await file.read(MAX_RESUME_BYTES + 1)
    if len(pdf_bytes) > MAX_RESUME_BYTES:
        raise HTTPException(status_code=400, detail="PDF exceeds the 2 MB size limit.")

    try:
        parsed = parse_resume_pdf(pdf_bytes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    clean_label = " ".join((label or "").strip().split())[:80]
    if not clean_label:
        clean_label = os.path.splitext(safe_filename)[0][:80] or "Resume"

    db.execute(
        "UPDATE user_resumes SET is_active = FALSE, updated_at = NOW() WHERE user_id = %s AND is_active = TRUE",
        (uid,),
    )
    inserted = db.execute(
        """
        INSERT INTO user_resumes (
            user_id, label, filename, page_count, full_text,
            tech_skills_text, extracted_skills_json, is_active
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s, TRUE)
        RETURNING id, label, filename, page_count, tech_skills_text,
                  extracted_skills_json, is_active, created_at, updated_at
        """,
        (
            uid,
            clean_label,
            safe_filename,
            parsed["page_count"],
            parsed["full_text"],
            parsed["tech_skills_text"],
            json.dumps(parsed["extracted_skills"]),
        ),
    ).fetchone()
    db.commit()

    return {
        "item": _serialize_resume(dict(inserted)),
        "is_scanned": parsed["is_scanned"],
        "section_found": parsed["section_found"],
        "count": existing_count + 1,
        "max_allowed": MAX_RESUMES_PER_USER,
    }


@router.delete("/{resume_id}")
def delete_resume(
    resume_id: int,
    current_user: dict = Depends(require_authenticated_user),
    db: psycopg.Connection = Depends(get_db),
):
    uid = current_user["id"]
    deleted = db.execute(
        "DELETE FROM user_resumes WHERE id = %s AND user_id = %s RETURNING id",
        (resume_id, uid),
    ).fetchone()
    if not deleted:
        raise HTTPException(status_code=404, detail="Resume not found")
    db.commit()
    return {"ok": True, "id": resume_id}


@public_router.post("/parse-resume")
async def public_parse_resume(
    file: UploadFile = File(...),
    _: None = Depends(enforce_ip_rate_limit),
):
    safe_filename = os.path.basename((file.filename or "resume.pdf").strip()) or "resume.pdf"
    if not safe_filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only .pdf files are supported.")

    pdf_bytes = await file.read(MAX_RESUME_BYTES + 1)
    if len(pdf_bytes) > MAX_RESUME_BYTES:
        raise HTTPException(status_code=400, detail="PDF exceeds the 2 MB size limit.")

    try:
        parsed = parse_resume_pdf(pdf_bytes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return {
        "filename": safe_filename,
        "page_count": parsed["page_count"],
        "tech_skills_text": parsed["tech_skills_text"],
        "extracted_skills": parsed["extracted_skills"],
        "is_scanned": parsed["is_scanned"],
        "section_found": parsed["section_found"],
        "section_oversized": parsed["section_oversized"],
    }
