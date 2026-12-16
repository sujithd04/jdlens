# Project Rules

1. **No Browser or Subagents:** Never open the built-in browser tool or spawn background subagents.
2. **Protect Context & Secrets:**
   - NEVER read, open, or print `data/auth.txt` (contains private login token).
   - NEVER read `data/proforma_list.json` or `data/proformas_raw.jsonl` (too large; wastes quota).
   - You may ONLY read `data/sample_proforma.json` to check JSON field names.
3. **Write Code Only — Do Not Execute:** Only create or edit Python scripts when asked. Do NOT run scripts, make network requests, or inspect the `data/` folder unless explicitly approved.