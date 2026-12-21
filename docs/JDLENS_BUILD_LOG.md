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

---

## Phase 5: Free-Tier Deployment & Smoke Testing

### Summary
Deployed **JDLens** (frontend on Cloudflare Pages) and the hardened **FastAPI** backend (on Render free tier) connected to Neon Postgres (`pgvector`), with end-to-end smoke testing across cold starts, RAG citations, SQL aggregate routing, and rate limits.

### Deployment URLs
- **Frontend (Cloudflare Pages):** `https://jdlens.pages.dev`
- **Backend API (Render Free Tier):** `https://jdlens-api.onrender.com`
- **Health Check:** `https://jdlens-api.onrender.com/api/health`

### Smoke-Test Checklist
- [x] **Cold-Start UX:** Non-blocking top banner appears after >3s while Render wakes up and auto-hides once `/api/health` returns `200 OK`.
- [x] **Auth & CORS:** Guest mode loads without login from `https://jdlens.pages.dev` with `ALLOWED_ORIGINS` configured on Render.
- [x] **Admin Lock:** `/api/auth/admin/*` returns `403` without matching `X-Admin-Key` header (`ADMIN_SECRET`).
- [x] **JD Explorer & Skill Matcher:** 200 seeded open-source JDs load cleanly; 1-click **Load Sample Resume** extracts and syncs skills and ranks JDs.
- [x] **JDPilot RAG & SQL Routing:** Aggregate queries (e.g., `"How many roles mention Python and SQL?"`) hit `sql_aggregate`; semantic queries stream grounded answers with clickable `Company — Role` citation chips.
- [x] **Rate Limits & Mobile Layout:** Per-IP (15 req/min) and daily LLM cap (`DAILY_LLM_CAP=250`) return friendly `429` notices; navbar, chat, and cards fit `< 640px` viewports without horizontal overflow.

### Challenges & Fixes
- **Render free-tier spin-down (30–50s cold starts):** Mitigated in Phase 4 with a non-blocking startup health probe and dismissible wake-up banner so the UI shell renders immediately.
- **CORS & environment parity:** Required `ALLOWED_ORIGINS`, `ADMIN_SECRET`, `DAILY_LLM_CAP`, `DATABASE_URL`, `GEMINI_API_KEY`, and `JINA_API_KEY` to be configured in Render environment settings alongside `VITE_API_URL` in Cloudflare Pages.
- **Frictionless Public Demo (No Login Gatekeeping):** Removed the login/signup gate (`AuthScreen`) and added a guest fallback in `get_current_user` (`backend/app/auth.py`) while keeping `require_admin` locked with `ADMIN_SECRET`. Migrated per-visitor personal state (`jdlens_guest_skills`, `jdlens_guest_stars`, `jdlens_guest_notes`, `jdlens_guest_custom_jds`) to client-side `localStorage` (`frontend/src/guestStorage.js`) with a **"Reset My Data"** navbar button.

---

## Future Improvements (Beyond Free-Tier / No-Card Constraints)

- **Always-on backend hosting:** Upgrade off free-tier spin-down to eliminate 30–50s Render cold starts.
- **Distributed Redis rate limiting:** Replace in-memory rate-limit counters with Redis so per-IP and daily LLM caps persist across server restarts and multiple workers.
- **Paid/higher-tier LLM & embedding quotas + automated eval CI pipeline:** Support higher concurrency without `DAILY_LLM_CAP` throttling and run `eval/eval.py` automatically on PRs.
- **Periodic automated ingestion of fresh public JDs with deduplication:** Schedule recurring ingestion jobs to refresh the open-source JD corpus and embeddings while deduplicating existing roles.

### Post-Deployment Troubleshooting & Mitigations
- **Persistent 401 Authentication required banner after removing login gate:**
  - *Root Cause:* Cloudflare Pages deployed the guest-mode frontend immediately while Render (jdlens-api) was still finishing its container rebuild for the guest-auth backend update (e6933ba).
  - *Mitigation:* Audited backend/ and frontend/src/ with Select-String to confirm no hidden 401 guards remained on public routes, verified GET /api/analytics/summary directly via curl.exe once Render finished deploying, and tested in an Incognito window.
- **Garbled UTF-8 punctuation in frontend/src/App.jsx:**
  - *Root Cause:* Encoding mismatch introduced while updating banner and badge strings in App.jsx.
  - *Mitigation:* Replaced the corrupted sequences with clean UTF-8 characters via System.IO.File.WriteAllText (UTF-8 without BOM), rebuilt frontend/dist, and redeployed to Cloudflare Pages.

- **Render initial deploy crash (DATABASE_URL truncation):** Re-pasted truncated Neon URL as a single line in Render env vars to fix startup.
- **Admin tab & 403 sanitization:** Gated Admin tab behind VITE_ENABLE_ADMIN in App.jsx and removed env var names from 403 responses.
- **Phase 1 leftover files:** Deleted berozgaar_deploy.zip, unemployed.jpg, .wrangler/, and docs/INTERVIEW_GUIDE.md before initial commit.

## Phase 6 - Quality, Speed & Demo Readiness Upgrades
- **Multi-field balanced dataset:** Updated seed_public_jds.py to filter out web design and customer service noise, cover 7 fields including GenAI/RAG and Docker/Kubernetes/PostgreSQL roles, require at least 3 extracted skills per JD, and re-embedded chunks with Jina 768-d.
- **Leaderboard 0/0 fix:** Marked JDs with 0 extracted skills as Not scored (is_scored=False) and sorted them to the bottom in matcher.py and MatcherTab.jsx.
- **Abstention citations fix:** Cleared citations in chat.py (SSE done payload and rag_cache) and RagChatTab.jsx whenever JDPilot abstains.
- **SQL AND/OR skill queries:** Extended chat.py SQL routing to handle counting and multi-skill filter questions (AND vs OR) across all indexed JDs.
- **Default sample resume:** Preloaded 15 sample resume skills on first visit in guestStorage.js while keeping Reset My Data clearing back to 0%.
- **Speed optimization:** Cached slim proforma list metadata with precomputed CTC and location in proformas.py so list requests avoid fetching full JD text blobs.
- **DB connection pooling & zero-DB warm guest reads:** Added an in-process LifoQueue Neon connection pool in db.py, removed eager DB checkout from guest get_current_user in auth.py, bypassed DB queries for warm guest reads in proformas.py/analytics.py/matcher.py, and consolidated chat.py to a single pooled checkout with async telemetry logging.
- **Final verification & dynamic badge:** Verified warm Render latencies (proformas 0.409s, analytics 0.943s, SQL chat 1.502s) and updated App.jsx header badge to display live corpus count.

## Phase 7 - Stitch AI UI Redesign
- Ported classic light-mode SaaS design system from Google Stitch via Antigravity across App, Market Overview, JD Explorer, Skill Matcher, JDPilot, and Add JD Modal while preserving all API contracts, guest localStorage state, and RAG guardrails.
