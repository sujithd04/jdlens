import hashlib
import hmac
import os
import secrets
import time
import uuid
from typing import Optional
import psycopg
from fastapi import Depends, Header, HTTPException
from .db import db_connection

PBKDF2_ITERATIONS = 200_000
SESSION_TTL_SECONDS = 30 * 24 * 3600  # 30 days


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS
    )
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        algo, iter_str, salt_hex, hash_hex = stored_hash.split("$", 3)
        if algo != "pbkdf2_sha256":
            return False
        iterations = int(iter_str)
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
    except (ValueError, TypeError):
        return False

    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return hmac.compare_digest(dk, expected)


def hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def create_session(db: psycopg.Connection, user_id: int) -> str:
    raw_token = secrets.token_urlsafe(32)
    token_hash = hash_token(raw_token)
    expires_at = int(time.time()) + SESSION_TTL_SECONDS
    db.execute(
        """
        INSERT INTO sessions (token_hash, user_id, expires_at)
        VALUES (%s, %s, %s)
        """,
        (token_hash, user_id, expires_at),
    )
    db.commit()
    return raw_token


def revoke_user_sessions(db: psycopg.Connection, user_id: int) -> None:
    db.execute("DELETE FROM sessions WHERE user_id = %s", (user_id,))


def extract_bearer_token(authorization: Optional[str]) -> Optional[str]:
    if not authorization:
        return None
    parts = authorization.strip().split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer" and parts[1].strip():
        return parts[1].strip()
    return None


NIL_VISITOR_ID = "00000000-0000-0000-0000-000000000000"


def parse_visitor_id(raw: Optional[str]) -> str:
    if not raw:
        return NIL_VISITOR_ID
    try:
        return str(uuid.UUID(raw.strip()))
    except (ValueError, AttributeError):
        return NIL_VISITOR_ID


GUEST_USER = {
    "id": 0,
    "username": "guest",
    "role": "guest",
    "status": "approved",
    "is_admin": False,
}


def get_current_user(
    authorization: Optional[str] = Header(default=None),
    x_visitor_id: Optional[str] = Header(default=None, alias="X-Visitor-Id"),
) -> dict:
    visitor_id = parse_visitor_id(x_visitor_id)
    raw_token = extract_bearer_token(authorization)
    if not raw_token:
        return {**GUEST_USER, "visitor_id": visitor_id}

    token_hash = hash_token(raw_token)
    now = int(time.time())
    with db_connection() as db:
        row = db.execute(
            """
            SELECT u.id, u.username, u.role, u.status, s.expires_at
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = %s
            """,
            (token_hash,),
        ).fetchone()

        if not row or row["expires_at"] <= now:
            if row:
                db.execute("DELETE FROM sessions WHERE token_hash = %s", (token_hash,))
                db.commit()
            return {**GUEST_USER, "visitor_id": visitor_id}

        if row["status"] != "approved":
            return {**GUEST_USER, "visitor_id": visitor_id}

        return {
            "id": row["id"],
            "username": row["username"],
            "role": row["role"],
            "status": row["status"],
            "visitor_id": visitor_id,
        }


def require_authenticated_user(
    current_user: dict = Depends(get_current_user),
) -> dict:
    if not current_user or int(current_user.get("id") or 0) <= 0:
        raise HTTPException(status_code=401, detail="Authentication required.")
    return current_user


def require_admin_secret(
    x_admin_key: str | None = Header(default=None, alias="X-Admin-Key"),
) -> None:
    secret = os.getenv("ADMIN_SECRET", "").strip()
    if not secret:
        raise HTTPException(
            status_code=403,
            detail="Admin endpoints are disabled.",
        )
    if not x_admin_key or not hmac.compare_digest(x_admin_key.strip(), secret):
        raise HTTPException(
            status_code=403,
            detail="Invalid or missing X-Admin-Key header.",
        )


def require_admin(
    current_user: dict = Depends(get_current_user),
    _: None = Depends(require_admin_secret),
) -> dict:
    if current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin access required.")
    return current_user