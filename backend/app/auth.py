import hashlib
import hmac
import os
import secrets
import time
from typing import Optional
import psycopg
from fastapi import Depends, Header, HTTPException
from .db import get_db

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


def get_current_user(
    authorization: Optional[str] = Header(default=None),
    db: psycopg.Connection = Depends(get_db),
) -> dict:
    raw_token = extract_bearer_token(authorization)
    if not raw_token:
        raise HTTPException(status_code=401, detail="Authentication required.")

    token_hash = hash_token(raw_token)
    now = int(time.time())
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
        raise HTTPException(
            status_code=401, detail="Session expired. Please sign in again."
        )

    if row["status"] != "approved":
        raise HTTPException(
            status_code=401, detail="Your account is not approved."
        )

    return {
        "id": row["id"],
        "username": row["username"],
        "role": row["role"],
        "status": row["status"],
    }


def require_admin_secret(
    x_admin_key: str | None = Header(default=None, alias="X-Admin-Key"),
) -> None:
    secret = os.getenv("ADMIN_SECRET", "").strip()
    if not secret:
        raise HTTPException(
            status_code=403,
            detail="Admin endpoints are disabled (ADMIN_SECRET is not configured).",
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