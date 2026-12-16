"""Lightweight in-memory rate limiting for public free-tier deployments."""

from __future__ import annotations

import os
import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timezone

from fastapi import HTTPException, Request

PER_IP_LIMIT = 15
PER_IP_WINDOW_SECONDS = 60

_lock = threading.Lock()
_ip_hits: dict[str, deque[float]] = defaultdict(deque)
_daily_date = datetime.now(timezone.utc).date()
_daily_llm_count = 0


def _get_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "").strip()
    if forwarded:
        return forwarded.split(",")[0].strip()
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def _get_daily_llm_cap() -> int:
    raw = os.getenv("DAILY_LLM_CAP", "250").strip()
    try:
        cap = int(raw)
        return max(1, cap)
    except ValueError:
        return 250


def enforce_ip_rate_limit(request: Request) -> None:
    """Enforces max 15 requests/minute per IP on expensive endpoints."""
    ip = _get_client_ip(request)
    now = time.monotonic()
    cutoff = now - PER_IP_WINDOW_SECONDS

    with _lock:
        dq = _ip_hits[ip]
        while dq and dq[0] <= cutoff:
            dq.popleft()
        if len(dq) >= PER_IP_LIMIT:
            raise HTTPException(
                status_code=429,
                detail=(
                    "Too many requests from your IP (max 15 requests/minute). "
                    "Please wait a moment and try again."
                ),
            )
        dq.append(now)


def enforce_llm_rate_limit(request: Request) -> None:
    """Enforces per-IP 15/min limit AND global daily LLM cap (default 250/day)."""
    global _daily_date, _daily_llm_count

    enforce_ip_rate_limit(request)

    cap = _get_daily_llm_cap()
    today = datetime.now(timezone.utc).date()

    with _lock:
        if today != _daily_date:
            _daily_date = today
            _daily_llm_count = 0
        if _daily_llm_count >= cap:
            raise HTTPException(
                status_code=429,
                detail=(
                    f"Daily AI request limit reached ({cap}/day). "
                    "Please try again tomorrow or browse JDs in JD Explorer & Skill Matcher."
                ),
            )
        _daily_llm_count += 1
