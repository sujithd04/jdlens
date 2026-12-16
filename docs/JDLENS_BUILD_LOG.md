# JDLens — Living Build Log

**App Name:** JDLens  
**AI Assistant:** JDPilot  
**Stack:** FastAPI, React, Tailwind CSS, Neon Postgres (`pgvector`), Jina Embeddings (`768-d`), Google Gemini  

---

## Phase 1 — Clean Workspace, Rebrand & Security Hygiene

### Summary
Prepared a clean public repository copy rebranded from the legacy campus placement app to **JDLens** (assistant **JDPilot**), stripped all campus portal scraping scripts, and added repository hygiene for secrets and build artifacts.

### Procedure
- Deleted campus/portal sync scripts (`sync_from_browser.py`, `fetch_ras.py`, `build_db.py`, `enrich_drive.py`).
- Rebranded backend (`backend/app/main.py`, `backend/app/routers/chat.py`) and frontend (`frontend/index.html`, `App.jsx`, `AuthScreen.jsx`, `RagChatTab.jsx`, `ExplorerTab.jsx`, `MatcherTab.jsx`, `api.js`) to **JDLens** / **JDPilot** while preserving internal DB table/column names (`proformas`, `proforma_index`, `rag_chunks`, `source='ras'`) for query compatibility.
- Updated `.gitignore` (`.env`, `.env.*`, `!.env.example`, `data/`, `*.db`, `*.sqlite`, `*.jsonl`, `node_modules/`, `__pycache__/`, `frontend/dist/`) and created `.env.example`.

---

## Phase 2 — Public Open-Source JD Seeding & Vector Ingestion

### Summary
Removed leftover meme/campus assets, replaced campus-specific evaluation queries with generic JD test cases, and seeded **200 public JDs** from Hugging Face (`jacob-hugging-face/job-descriptions`) into a fresh Neon Postgres database, generating **1,219 Jina `768-d` chunks** locally in **135.9s**.

### Procedure
- Deleted `frontend/public/unemployed.jpg`, `frontend/public/too-early.webp`, `eval/results_hybrid.json`, and `eval/results_vector.json`; updated `eval/eval_dataset.json` with 5 generic sample JD queries.
- Created `backend/scripts/seed_public_jds.py` with Hugging Face dataset ingestion (`jacob-hugging-face/job-descriptions`) and a 150-JD synthetic tech fallback, reusing `classify_profile` and `extract_skills` from `backend/app/services/skills.py`.
- Ran `seed_public_jds.py` followed by `python backend/scripts/finish_ingest.py` to populate `rag_chunks` with 1,219 `768-d` Jina embeddings in 135.9s.

### Challenges & Fixes
- **Missing `.env` during initial seed:** `seed_public_jds.py` required `DATABASE_URL` from `.env` at repo root; created `.env` from `.env.example` with live Neon Postgres, Gemini, and Jina credentials before running the seed and ingestion pipeline.

---

## Phase 3 — Backend Hardening for Public Free-Tier Deployment

### Summary
Hardened the FastAPI backend for public deployment with admin secret enforcement, in-memory per-IP and daily LLM rate limiting, input/upload caps, `<untrusted_data>` prompt-injection delimiters, deterministic SQL aggregate routing, and graceful search-only fallback on LLM/embedding failures.

### Procedure
1. **Admin Endpoint Lock (`backend/app/auth.py`):**
   - Added `require_admin_secret` dependency inside `require_admin`, requiring `X-Admin-Key` header to match `os.getenv("ADMIN_SECRET")` via constant-time `hmac.compare_digest`. Returns HTTP 403 immediately if `ADMIN_SECRET` is unset or invalid.
2. **In-Memory Rate Limiting & Input Caps (`backend/app/rate_limit.py`, `chat.py`, `jds.py`, `matcher.py`):**
   - Implemented thread-safe sliding-window per-IP rate limiting (max **15 req/min per IP**) on `/api/chat`, `/api/jds/parse`, and `/api/matcher/extract-from-text`.
   - Implemented global daily LLM cap (default **250 req/day**, configurable via `DAILY_LLM_CAP`), resetting at UTC midnight and returning HTTP 429 with a friendly message.
   - Enforced max chat query length (**600 chars**) and upload limits (**2 MB max**, `.pdf` or `.txt` only, processed strictly in-memory with zero disk persistence).
3. **Prompt Injection & Verifiability (`backend/app/routers/chat.py`, `backend/app/routers/jds.py`):**
   - Wrapped retrieved JD chunks and user-uploaded JD text in `<untrusted_data>...</untrusted_data>` delimiters.
   - Hardened `SYSTEM_PROMPT` and `PARSE_SYSTEM_PROMPT` to treat `<untrusted_data>` strictly as data, ignore embedded instructions, never claim DB write capabilities, and explicitly abstain when evidence is missing.
   - Ensured every RAG `meta` payload includes clickable/identifiable source metadata (`id`, `proforma_id`, `source`, `company`, `role`, `profile`, `section`, `similarity`, `snippet`).
4. **Aggregate SQL Routing & Graceful Fallback (`backend/app/routers/chat.py`, `backend/app/services/rag.py`):**
   - Added `_is_aggregate_query` + `_run_aggregate_sql_route` for counting, listing, and comparison queries (`how many`, `count`, `list all`, `compare`), querying `proformas` and `proforma_index` directly via SQL instead of relying solely on top-k vector chunks.
   - Wrapped Jina `embed_query` in `retrieve_chunks` with a Postgres FTS (`content_tsv`) fallback if the embedding API is unavailable.
   - Wrapped Gemini streaming in `chat.py` and `generate_content` in `jds.py`: on 429/503/quota/timeout, JDPilot returns `"JDPilot AI is temporarily at capacity; showing matching JDs from search instead."` along with the retrieved JD search results (skipping cache persistence for fallback responses).

### Challenges & Fixes
- **Free-tier quota exhaustion risk:** Without a global daily cap and per-IP throttling, a public demo could exhaust Gemini/Jina free-tier quotas quickly. Added zero-dependency in-memory rate limiting (`rate_limit.py`) plus graceful search fallback so the app remains usable even if LLM capacity is temporarily exhausted.
- **Top-k vector blind spots on counting/comparison queries:** Vector search alone cannot accurately answer `"how many"` or `"list all"` queries. Routing aggregate/comparison patterns to deterministic SQL queries over `proformas`/`proforma_index` guarantees exact counts and complete citation metadata.

---

## Phase 4 — Frontend Polish, Cold-Start UX & Mobile Responsiveness

### Summary
Polished the React frontend for public demo visitors, free-tier backend cold starts, privacy transparency, and mobile responsiveness (`< 640px`), and verified the production bundle with `npm run build`.

### Procedure
1. **Non-Blocking Cold-Start Banner (`frontend/src/App.jsx`, `frontend/src/api.js`):**
   - Removed the blocking full-screen loading gate so the UI shell renders immediately.
   - Added `api.health()` startup check (`GET /api/health`): if it takes >3 seconds, displays a dismissible top banner (`"Waking up JDPilot server (free-tier cold start can take ~30–50s on first load)..."`), auto-hides on HTTP 200, and provides a **Retry** button if unreachable.
2. **Public Demo & Privacy Trust Signals (`App.jsx`, `MatcherTab.jsx`, `AddJdModal.jsx`):**
   - Added `"Public Demo • Powered by 200 open-source sample JDs"` badge in the header (and a responsive strip on smaller screens).
   - Added privacy notice (`"Uploaded text is sent to Google Gemini for parsing and is not stored on our servers."`) in both `MatcherTab.jsx` and `AddJdModal.jsx` (and updated `AddJdModal.jsx` file picker to accept `.pdf` and `.txt`).
   - Added a 1-click **"Load Sample Resume"** button in `MatcherTab.jsx` that pre-fills a realistic SDE/AI-ML sample resume and runs skill extraction immediately.
3. **JDPilot Onboarding, Verifiable Citations & Fallback UX (`RagChatTab.jsx`):**
   - Updated the 4 clickable starter prompts to cover count/list (`"How many roles mention Python and SQL?"`), comparison, skills, and role-specific queries.
   - Ensured citation chips wrap cleanly and display `Company — Role` with click-to-open in JD Explorer.
   - Added friendly handling for HTTP 429 rate-limit responses and a `"Search Fallback • AI at capacity"` badge when the backend falls back to search-only results.
4. **Mobile Responsiveness (`< 640px`):**
   - Made the header and navigation tabs wrap cleanly into a scrollable second row on mobile, prevented horizontal overflow (`overflow-x-hidden`), and made skill inputs, citation chips, and chat composer responsive.

### Challenges & Fixes
- **Duplicate function signature during refactor in `MatcherTab.jsx`:** Extracting `extractAndSyncSkills` initially left a stale `handleExtractFromResume` line above it; caught immediately during review and cleaned up before running `npm run build`.
- **Navbar crowding on `< 640px` viewports:** Added responsive `order-*` and `flex-wrap` rules in `App.jsx` so the brand/actions stay on row 1 and the tab bar scrolls cleanly on row 2 without horizontal page overflow.
