import os
import sys
from pathlib import Path
import requests

DB_PATH = Path(os.getenv("DB_PATH", "/app/data/ras_rc18.db"))
GITHUB_REPO = os.getenv("GITHUB_REPO", "").strip()      # e.g. sujithd04/berozgaar
GITHUB_TOKEN = os.getenv("GITHUB_TOKEN", "").strip()
RELEASE_TAG = os.getenv("DB_RELEASE_TAG", "temp-db").strip()


def main() -> None:
    if DB_PATH.exists() and DB_PATH.stat().st_size > 0:
        print(f"[cloud-db] Found existing DB at {DB_PATH}")
        return

    if not GITHUB_REPO or not GITHUB_TOKEN:
        print("[cloud-db] GITHUB_REPO or GITHUB_TOKEN not set; skipping fetch.")
        return

    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    headers = {
        "Authorization": f"Bearer {GITHUB_TOKEN}",
        "Accept": "application/vnd.github+json",
    }

    rel_url = f"https://api.github.com/repos/{GITHUB_REPO}/releases/tags/{RELEASE_TAG}"
    rel_resp = requests.get(rel_url, headers=headers, timeout=30)
    rel_resp.raise_for_status()

    assets = rel_resp.json().get("assets", [])
    asset = next((a for a in assets if a.get("name") == "ras_rc18.db"), None)
    if not asset:
        print(f"[cloud-db] ERROR: ras_rc18.db not found in release '{RELEASE_TAG}'")
        sys.exit(1)

    dl_headers = {
        "Authorization": f"Bearer {GITHUB_TOKEN}",
        "Accept": "application/octet-stream",
    }
    print(f"[cloud-db] Downloading ras_rc18.db from {GITHUB_REPO}@{RELEASE_TAG}...")
    with requests.get(asset["url"], headers=dl_headers, stream=True, timeout=120) as r:
        r.raise_for_status()
        with open(DB_PATH, "wb") as f:
            for chunk in r.iter_content(chunk_size=1024 * 256):
                if chunk:
                    f.write(chunk)

    size_mb = DB_PATH.stat().st_size / (1024 * 1024)
    print(f"[cloud-db] Saved {DB_PATH} ({size_mb:.2f} MB)")


if __name__ == "__main__":
    main()