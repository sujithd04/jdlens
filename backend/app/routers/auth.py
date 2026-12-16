import re
from typing import Optional
import psycopg
from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel
from ..auth import (
    create_session,
    extract_bearer_token,
    get_current_user,
    hash_password,
    hash_token,
    require_admin,
    revoke_user_sessions,
    verify_password,
)
from ..db import get_db

router = APIRouter(prefix="/api/auth", tags=["Auth"])

USERNAME_RE = re.compile(r"^[a-z0-9_.-]{3,30}$")


class AuthCredentials(BaseModel):
    username: str
    password: str


def _serialize_user(row: dict) -> dict:
    created = row.get("created_at")
    return {
        "id": row["id"],
        "username": row["username"],
        "role": row["role"],
        "status": row["status"],
        "created_at": created.isoformat() if hasattr(created, "isoformat") else created,
    }


@router.get("/status")
def auth_status(db: psycopg.Connection = Depends(get_db)):
    cnt = db.execute("SELECT COUNT(*) AS cnt FROM users").fetchone()["cnt"]
    return {"needs_setup": cnt == 0}


@router.post("/register")
def register(payload: AuthCredentials, db: psycopg.Connection = Depends(get_db)):
    username = (payload.username or "").strip().lower()
    password = payload.password or ""

    if not USERNAME_RE.match(username):
        raise HTTPException(
            status_code=400,
            detail="Username must be 3-30 characters using letters, numbers, '.', '_', or '-'.",
        )
    if len(password) < 6:
        raise HTTPException(
            status_code=400, detail="Password must be at least 6 characters."
        )

    existing_count = db.execute("SELECT COUNT(*) AS cnt FROM users").fetchone()["cnt"]
    is_first = existing_count == 0
    role = "admin" if is_first else "user"
    status = "approved" if is_first else "pending"
    pw_hash = hash_password(password)

    try:
        row = db.execute(
            """
            INSERT INTO users (username, password_hash, role, status)
            VALUES (%s, %s, %s, %s)
            RETURNING id
            """,
            (username, pw_hash, role, status),
        ).fetchone()
        db.commit()
    except psycopg.IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="That username is already taken.")

    user_id = row["id"]
    user_obj = {
        "id": user_id,
        "username": username,
        "role": role,
        "status": status,
    }

    if is_first:
        token = create_session(db, user_id)
        return {
            "status": "approved",
            "token": token,
            "user": user_obj,
            "message": "Admin account created! You are signed in.",
        }

    return {
        "status": "pending",
        "token": None,
        "user": user_obj,
        "message": "Account created! Wait for admin approval before signing in.",
    }


@router.post("/login")
def login(payload: AuthCredentials, db: psycopg.Connection = Depends(get_db)):
    username = (payload.username or "").strip().lower()
    password = payload.password or ""

    row = db.execute(
        "SELECT id, username, password_hash, role, status FROM users WHERE username = %s",
        (username,),
    ).fetchone()

    if not row or not verify_password(password, row["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid username or password.")

    if row["status"] == "pending":
        raise HTTPException(
            status_code=403,
            detail="Your account is pending admin approval. Check back once approved.",
        )
    if row["status"] != "approved":
        raise HTTPException(
            status_code=403,
            detail="Your account access has been revoked or rejected.",
        )

    token = create_session(db, row["id"])
    return {
        "token": token,
        "user": {
            "id": row["id"],
            "username": row["username"],
            "role": row["role"],
            "status": row["status"],
        },
    }


@router.post("/logout")
def logout(
    authorization: Optional[str] = Header(default=None),
    db: psycopg.Connection = Depends(get_db),
):
    raw_token = extract_bearer_token(authorization)
    if raw_token:
        db.execute("DELETE FROM sessions WHERE token_hash = %s", (hash_token(raw_token),))
        db.commit()
    return {"ok": True}


@router.get("/me")
def get_me(current_user: dict = Depends(get_current_user)):
    return {"user": current_user}


@router.get("/admin/users")
def list_users(
    _admin: dict = Depends(require_admin),
    db: psycopg.Connection = Depends(get_db),
):
    rows = db.execute(
        """
        SELECT id, username, role, status, created_at
        FROM users
        ORDER BY
            CASE status
                WHEN 'pending' THEN 0
                WHEN 'approved' THEN 1
                ELSE 2
            END,
            created_at DESC
        """
    ).fetchall()
    users = [_serialize_user(r) for r in rows]
    pending_count = sum(1 for u in users if u["status"] == "pending")
    return {"pending_count": pending_count, "users": users}


def _set_user_status(
    db: psycopg.Connection, user_id: int, new_status: str, revoke: bool
) -> dict:
    row = db.execute(
        "SELECT id, username, role, status FROM users WHERE id = %s",
        (user_id,),
    ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="User not found.")
    if row["role"] == "admin" and new_status != "approved":
        raise HTTPException(status_code=400, detail="Cannot revoke or reject the admin account.")

    db.execute("UPDATE users SET status = %s WHERE id = %s", (new_status, user_id))
    if revoke:
        revoke_user_sessions(db, user_id)
    db.commit()
    return {"ok": True, "user_id": user_id, "status": new_status}


@router.post("/admin/users/{user_id}/approve")
def approve_user(
    user_id: int,
    _admin: dict = Depends(require_admin),
    db: psycopg.Connection = Depends(get_db),
):
    return _set_user_status(db, user_id, "approved", revoke=False)


@router.post("/admin/users/{user_id}/reject")
def reject_user(
    user_id: int,
    _admin: dict = Depends(require_admin),
    db: psycopg.Connection = Depends(get_db),
):
    return _set_user_status(db, user_id, "rejected", revoke=True)


@router.post("/admin/users/{user_id}/revoke")
def revoke_user(
    user_id: int,
    _admin: dict = Depends(require_admin),
    db: psycopg.Connection = Depends(get_db),
):
    return _set_user_status(db, user_id, "revoked", revoke=True)


@router.delete("/admin/users/{user_id}")
def delete_user(
    user_id: int,
    _admin: dict = Depends(require_admin),
    db: psycopg.Connection = Depends(get_db),
):
    row = db.execute(
        "SELECT id, role FROM users WHERE id = %s",
        (user_id,),
    ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="User not found.")
    if row["role"] == "admin":
        raise HTTPException(status_code=400, detail="Cannot delete the admin account.")

    db.execute("DELETE FROM sessions WHERE user_id = %s", (user_id,))
    db.execute("DELETE FROM user_skills WHERE user_id = %s", (user_id,))
    db.execute("DELETE FROM user_tracking WHERE user_id = %s", (user_id,))
    db.execute("DELETE FROM custom_jds WHERE user_id = %s", (user_id,))
    db.execute("DELETE FROM rag_chunks WHERE user_id = %s", (user_id,))
    db.execute("DELETE FROM rag_cache WHERE user_id = %s", (user_id,))
    db.execute("DELETE FROM users WHERE id = %s", (user_id,))
    db.commit()
    return {"ok": True, "user_id": user_id}
DEFAULT_ROADMAP_NOTES = (
    "- [Skill Matcher] Add a PDF resume upload option that extracts skills specifically from the "
    "\"Technical Skills\" (or similar heading) section rather than scanning the entire resume.\n"
)


class RoadmapNotesPayload(BaseModel):
    notes: str


@router.get("/admin/roadmap-notes")
def get_roadmap_notes(
    _admin: dict = Depends(require_admin),
    db: psycopg.Connection = Depends(get_db),
):
    row = db.execute(
        "SELECT value FROM app_meta WHERE key = 'admin_roadmap_notes'"
    ).fetchone()
    if not row:
        db.execute(
            """
            INSERT INTO app_meta (key, value)
            VALUES ('admin_roadmap_notes', %s)
            ON CONFLICT (key) DO NOTHING
            """,
            (DEFAULT_ROADMAP_NOTES,),
        )
        db.commit()
        return {"notes": DEFAULT_ROADMAP_NOTES}
    return {"notes": row["value"] or ""}


@router.put("/admin/roadmap-notes")
def save_roadmap_notes(
    payload: RoadmapNotesPayload,
    _admin: dict = Depends(require_admin),
    db: psycopg.Connection = Depends(get_db),
):
    db.execute(
        """
        INSERT INTO app_meta (key, value)
        VALUES ('admin_roadmap_notes', %s)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
        """,
        (payload.notes,),
    )
    db.commit()
    return {"ok": True, "notes": payload.notes}
