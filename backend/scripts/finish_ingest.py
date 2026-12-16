import html, json, os, re, sys, time
import requests, psycopg
from psycopg.rows import dict_row
from dotenv import load_dotenv

load_dotenv(".env")
DB_URL = os.environ["DATABASE_URL"]
JINA_KEY = os.environ["JINA_API_KEY"].strip()
JINA_URL = "https://api.jina.ai/v1/embeddings"
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
DRIVE_RE = re.compile(r"https?://(?:drive|docs)\.google\.com/\S+", re.I)
PHONE_RE = re.compile(r"(?<!\d)(?:\+91[\s-]?)?[6-9]\d{9}(?!\d)")
TAG_RE = re.compile(r"<[^>]+>")

def clean(v):
    if not v: return ""
    t = html.unescape(TAG_RE.sub(" ", str(v)))
    t = EMAIL_RE.sub("[REDACTED_EMAIL]", DRIVE_RE.sub("[REDACTED_LINK]", PHONE_RE.sub("[REDACTED_PHONE]", t)))
    return re.sub(r"\n{3,}", "\n\n", re.sub(r"[ \t]+", " ", t)).strip()

def split_text(t, max_len=1400, overlap=120):
    t = t.strip()
    if len(t) <= max_len: return [t] if t else []
    out, i, n = [], 0, len(t)
    while i < n:
        e = min(i + max_len, n)
        if e < n:
            cut = t.rfind("\n", i + max_len // 2, e)
            if cut == -1: cut = t.rfind(". ", i + max_len // 2, e)
            if cut > i: e = cut + 1
        c = t[i:e].strip()
        if c: out.append(c)
        if e >= n: break
        i = max(e - overlap, i + 1)
    return out

def parse_cgpa(rj):
    for k in ("cpi_cutoff", "cpi_criteria"):
        m = re.search(r"\d+(?:\.\d+)?", str(rj.get(k) or ""))
        if m and 0 < float(m.group(0)) <= 10.0: return float(m.group(0))
    return None

def build_chunks(row):
    try: rj = json.loads(row.get("raw_json") or "{}")
    except Exception: rj = {}
    if not isinstance(rj, dict): rj = {}
    try: skills = json.loads(row.get("skills_json") or "[]")
    except Exception: skills = []
    co, role = (row.get("company_name") or "").strip(), (row.get("role") or "").strip()
    prof, sub = (row.get("profile_category") or "Other").strip(), (row.get("sub_profile") or "General").strip()
    cgpa, branch = parse_cgpa(rj), clean(rj.get("additional_eligibility"))[:300]
    ov = [f"Company: {co}", f"Role: {role}", f"Profile: {prof} / {sub}"]
    for lbl, k in (("Location","tentative_job_location"),("Org","type_of_org"),("Skills","skill_set"),("Deadline","deadline")):
        v = clean(rj.get(k))
        if v: ov.append(f"{lbl}: {v}")
    if skills: ov.append("Extracted Skills: " + ", ".join(skills))
    cp = [f"Package: {clean(row.get('package_info'))}"] if clean(row.get("package_info")) else []
    for lbl, k in (("CTC","cost_to_company"),("CTC INR","ctc_inr"),("Base","base"),("Gross","gross"),("Details","package_details"),("Perks","perks"),("Bond","bond_details")):
        v = clean(rj.get(k))
        if v and v.lower() not in {"0","0.0","n/a","na","nil","none","-"}: cp.append(f"{lbl}: {v}")
    el = [f"CPI Cutoff: {cgpa}"] if cgpa is not None else []
    for lbl, k in (("CPI Criteria","cpi_criteria"),("Eligibility","additional_eligibility"),("Backlog","backlog_eligibility")):
        v = clean(rj.get(k))
        if v and v.lower() not in {"0","n/a","na","nil","none","-"}: el.append(f"{lbl}: {v}")
    jd = clean(rj.get("job_description")) or clean(row.get("clean_text"))
    dr = clean(row.get("drive_jd_text"))
    out, idx = [], 0
    for sec, body in (("overview","\n".join(ov)),("compensation","\n".join(cp)),("eligibility","\n".join(el)),("job_description",jd),("drive_jd",dr)):
        if len(body) < 15: continue
        pfx = f"[Company: {co} | Role: {role} | Profile: {prof}/{sub} | Section: {sec}]\n"
        for p in split_text(body):
            out.append({"source":"ras","proforma_id":row["id"],"user_id":None,"company":co,"role":role,"profile":prof,"sub_profile":sub,"branch":branch,"cgpa":cgpa,"section":sec,"chunk_index":idx,"content":pfx+p})
            idx += 1
    return out

def pick_model():
    hdr = {"Authorization": f"Bearer {JINA_KEY}", "Content-Type": "application/json"}
    for m in ("jina-embeddings-v5-text-nano", "jina-embeddings-v3"):
        r = requests.post(JINA_URL, headers=hdr, json={"model":m,"task":"retrieval.passage","dimensions":768,"normalized":True,"input":["test"]}, timeout=20)
        if r.status_code == 200 and len(r.json()["data"][0]["embedding"]) == 768:
            print(f"Jina OK | model={m} | dims=768", flush=True)
            return m
        print(f"Model {m} skipped ({r.status_code}): {r.text[:120]}", flush=True)
    raise RuntimeError("No Jina embedding model succeeded—check JINA_API_KEY.")

def jina_embed(model, texts):
    hdr = {"Authorization": f"Bearer {JINA_KEY}", "Content-Type": "application/json"}
    payload = {"model":model,"task":"retrieval.passage","dimensions":768,"normalized":True,"input":texts}
    for attempt in range(1, 7):
        try:
            r = requests.post(JINA_URL, headers=hdr, json=payload, timeout=45)
            if r.status_code == 200:
                j = r.json()
                data = sorted(j["data"], key=lambda x: x["index"])
                return [d["embedding"] for d in data], j.get("usage", {}).get("total_tokens", 0)
            wait = min(60, 10 * attempt)
            print(f"  [retry {attempt}/6] HTTP {r.status_code}: {r.text[:120]} -> sleep {wait}s", flush=True)
            time.sleep(wait)
        except Exception as e:
            wait = min(60, 10 * attempt)
            print(f"  [retry {attempt}/6] {e} -> sleep {wait}s", flush=True)
            time.sleep(wait)
    raise RuntimeError("Jina embed failed after 6 retries.")

def conn():
    for attempt in range(1, 8):
        try:
            return psycopg.connect(DB_URL, row_factory=dict_row, prepare_threshold=None, connect_timeout=20)
        except Exception as e:
            wait = min(30, 4 * attempt)
            print(f"  [db retry {attempt}/7] {e} -> sleep {wait}s", flush=True)
            time.sleep(wait)
    raise RuntimeError("Neon DB connect failed after 7 retries.")

def main():
    t0 = time.time()
    model = pick_model()
    fresh = "--fresh" in sys.argv
    with conn() as c:
        cols = {r["column_name"] for r in c.execute("SELECT column_name FROM information_schema.columns WHERE table_name='rag_chunks'").fetchall()}
        if fresh:
            c.execute("TRUNCATE TABLE rag_chunks, rag_cache")
            c.commit()
            print("Cleared old Gemini chunks & cache.", flush=True)
        done = {r["proforma_id"] for r in c.execute("SELECT DISTINCT proforma_id FROM rag_chunks WHERE source='ras'").fetchall()} if "source" in cols else set()
        existing = c.execute("SELECT COUNT(*) AS n FROM rag_chunks").fetchone()["n"]
        rows = c.execute("SELECT p.id,p.company_name,p.role,p.package_info,p.clean_text,p.drive_jd_text,p.raw_json,COALESCE(pi.profile_category,'Other') AS profile_category,COALESCE(pi.sub_profile,'General') AS sub_profile,COALESCE(pi.skills_json,'[]') AS skills_json FROM proformas p LEFT JOIN proforma_index pi ON p.id=pi.proforma_id ORDER BY p.id").fetchall()
    rem = [r for r in rows if r["id"] not in done]
    print(f"Remaining: {len(rem)}/{len(rows)} proformas (existing chunks: {existing})", flush=True)
    batches, cur_p, cur_c = [], [], []
    for r in rem:
        ch = build_chunks(r)
        if not ch: continue
        if cur_c and len(cur_c) + len(ch) > 45:
            batches.append((cur_p, cur_c)); cur_p, cur_c = [], []
        cur_p.append(r["id"]); cur_c.extend(ch)
    if cur_c: batches.append((cur_p, cur_c))
    icols = [x for x in ("source","proforma_id","user_id","company","role","profile","sub_profile","branch","cgpa","section","chunk_index","content","embedding") if x in cols]
    sql = f"INSERT INTO rag_chunks ({','.join(icols)}) VALUES ({','.join('%s::vector' if x=='embedding' else '%s' for x in icols)})"
    win_start, win_toks, total_toks, new_chunks, done_n = time.time(), 0, 0, 0, len(done)
    for bi, (pids, chs) in enumerate(batches, 1):
        est = sum(len(x["content"]) for x in chs) // 4
        if win_toks + est > 85000:
            pause = max(1.0, 61.0 - (time.time() - win_start))
            print(f"  [pacing] {win_toks} toks used in window -> sleep {pause:.0f}s", flush=True)
            time.sleep(pause)
            win_start, win_toks = time.time(), 0
        bt = time.time()
        vecs, used = jina_embed(model, [x["content"] for x in chs])
        win_toks += used or est; total_toks += used or est
        if time.time() - win_start >= 60: win_start, win_toks = time.time(), 0
        params = [tuple("[" + ",".join(f"{v:.6f}" for v in vec) + "]" if col == "embedding" else ch[col] for col in icols) for ch, vec in zip(chs, vecs)]
        for attempt in range(1, 7):
            try:
                with conn() as c:
                    with c.cursor() as cur: cur.executemany(sql, params)
                    c.commit()
                break
            except Exception as e:
                if attempt == 6:
                    raise
                wait = min(30, 5 * attempt)
                print(f"  [insert retry {attempt}/6] {e} -> sleep {wait}s", flush=True)
                time.sleep(wait)
        new_chunks += len(chs); done_n += len(pids)
        print(f"[{bi}/{len(batches)}] +{len(pids)}p (+{len(chs)}c, {used} tok) {time.time()-bt:.1f}s | {done_n}/{len(rows)}p, {existing+new_chunks}c", flush=True)
    print(f"\nDONE! model={model} | {done_n}/{len(rows)} proformas | {existing+new_chunks} chunks | {total_toks} tokens | {time.time()-t0:.1f}s", flush=True)

if __name__ == "__main__": main()