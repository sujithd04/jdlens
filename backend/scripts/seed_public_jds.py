import html, json, os, random, re, sys, time
from pathlib import Path
from dotenv import load_dotenv
import psycopg
from psycopg.rows import dict_row

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.app.db import init_app_tables
from backend.app.services.skills import classify_profile, extract_skills

load_dotenv(REPO_ROOT / ".env")
load_dotenv()

CATEGORY_QUOTAS = {
    "Software": 50,
    "AI": 35,
    "ML": 25,
    "Data": 35,
    "Quant & Finance": 20,
    "Product & Consulting": 15,
    "Core Engineering": 20,
}

TAG_RE = re.compile(r"<[^>]+>")
EXCLUDE_ROLE_RE = re.compile(
    r"\b(?:customer service|call center|telemarketer|retail|cashier|receptionist|"
    r"web designer|graphic designer|wordpress|wix|seo specialist|copywriter|"
    r"sales representative|account executive|recruiter|hr )\b",
    re.I,
)
AI_TERMS_RE = re.compile(
    r"\b(?:ai|artificial intelligence|machine learning|deep learning|llm|rag|"
    r"genai|generative ai|pytorch|tensorflow|nlp|computer vision|transformers|"
    r"langchain|langgraph|vector database|embeddings)\b",
    re.I,
)
SALARY_RE = re.compile(
    r"(?:\$\s?\d{2,3}(?:,\d{3})*(?:\s*[-to]+\s*\$?\d{2,3}(?:,\d{3})*)?(?:\s*/\s*(?:yr|year))?|"
    r"\d{1,2}(?:\.\d+)?\s*[-to]+\s*\d{1,2}(?:\.\d+)?\s*LPA|\b\d{1,2}(?:\.\d+)?\s*LPA\b)",
    re.I,
)

LOCATIONS = [
    "Bengaluru (Hybrid)",
    "Hyderabad (Hybrid)",
    "Remote",
    "San Francisco, CA (Hybrid)",
    "New York, NY",
    "Seattle, WA",
    "Pune (Hybrid)",
    "London, UK (Hybrid)",
]

SALARY_BY_CATEGORY = {
    "AI": "$150,000 - $200,000 / year",
    "ML": "$145,000 - $190,000 / year",
    "Software": "$130,000 - $175,000 / year",
    "Data": "$120,000 - $165,000 / year",
    "Quant & Finance": "$165,000 - $235,000 / year",
    "Product & Consulting": "$130,000 - $175,000 / year",
    "Core Engineering": "$115,000 - $155,000 / year",
}


def connect_db(db_url: str):
    for attempt in range(1, 8):
        try:
            return psycopg.connect(
                db_url, row_factory=dict_row, prepare_threshold=None, connect_timeout=20
            )
        except Exception as exc:
            wait = min(20, 3 * attempt)
            print(f"  [db retry {attempt}/7] {exc} -> sleep {wait}s", flush=True)
            time.sleep(wait)
    raise RuntimeError("Could not connect to Neon Postgres after 7 attempts.")


def clean_text_block(text: str) -> str:
    if not text:
        return ""
    cleaned = html.unescape(TAG_RE.sub(" ", str(text)))
    cleaned = re.sub(r"[ \t]+", " ", cleaned)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


def extract_salary(text: str, category: str) -> str:
    m = SALARY_RE.search(text or "")
    return m.group(0).strip() if m else SALARY_BY_CATEGORY.get(category, "$120,000 - $160,000 / year")


def load_hf_candidates(max_per_cat: int = 10) -> dict[str, list[dict]]:
    from datasets import load_dataset

    ds = load_dataset("jacob-hugging-face/job-descriptions", split="train")
    buckets: dict[str, list[dict]] = {k: [] for k in CATEGORY_QUOTAS}
    seen: set[tuple[str, str]] = set()
    rng = random.Random(42)

    for item in ds:
        company = clean_text_block(item.get("company_name") or "") or "OpenTech Corp"
        role = clean_text_block(item.get("position_title") or "") or "Software Engineer"
        if EXCLUDE_ROLE_RE.search(role):
            continue
        jd_text = clean_text_block(item.get("job_description") or "")
        if len(jd_text) < 180:
            continue
        key = (company.lower(), role.lower())
        if key in seen:
            continue
        skills = extract_skills(jd_text)
        if len(skills) < 3:
            continue
        cat, sub = classify_profile(role, role, jd_text)
        if cat not in buckets or len(buckets[cat]) >= max_per_cat:
            continue
        seen.add(key)
        buckets[cat].append(
            {
                "company_name": company[:160],
                "role": role[:160],
                "clean_text": jd_text[:12000],
                "location": rng.choice(LOCATIONS),
                "package_info": extract_salary(jd_text, cat),
                "eligibility": "B.S./M.S. in Engineering, Computer Science, or equivalent practical experience.",
                "org_type": "Enterprise Tech",
                "profile_cat": cat,
                "sub_profile": sub,
                "skills": skills,
            }
        )
        if all(len(v) >= max_per_cat for v in buckets.values()):
            break
    return buckets


def build_curated_pool() -> dict[str, list[dict]]:
    rng = random.Random(108)
    companies = [
        ("AetherCloud", "Cloud Infrastructure"),
        ("VectorPulse AI", "Applied AI"),
        ("FinGrid Systems", "Fintech"),
        ("NebulaData", "Data Platform"),
        ("Kinetix Robotics", "Autonomy & Robotics"),
        ("SynthCore Labs", "Developer Tools"),
        ("Meridian Quant", "Quantitative Trading"),
        ("ScaleForge", "Distributed Systems"),
        ("CortexMesh", "Enterprise AI"),
        ("PulseCommerce", "E-Commerce Tech"),
        ("VanguardSec", "Cybersecurity"),
        ("OrbitML", "MLOps"),
        ("StreamlineDB", "Database Systems"),
        ("Helios Compute", "GPU Cloud"),
        ("Catalyst Analytics", "Decision Intelligence"),
        ("StrataSilicon", "Semiconductors & Embedded"),
        ("ApexAlpha Capital", "Systematic Trading"),
        ("LuminaHealth AI", "Healthcare AI"),
        ("NexusPay", "Payments Infrastructure"),
        ("AeroDynamics Lab", "Autonomous Systems"),
        ("DeepIndex", "Search & Retrieval"),
        ("VertexOps", "Platform Engineering"),
        ("SignalWorks", "Edge & IoT"),
        ("FoundryTech", "Enterprise SaaS"),
    ]
    archetypes = [
        ("Software", "Backend Software Engineer", ["Python", "FastAPI", "PostgreSQL", "Docker", "Kubernetes", "Redis", "REST APIs"], "Architect low-latency microservices, transactional PostgreSQL schemas, and containerized API gateways.", "$135,000 - $180,000 / year"),
        ("Software", "Full Stack Software Engineer", ["TypeScript", "React", "Node.js", "PostgreSQL", "Tailwind", "Docker", "REST APIs"], "Build responsive React web applications backed by strongly-typed Node.js and PostgreSQL services.", "$125,000 - $168,000 / year"),
        ("Software", "Cloud & DevOps Platform Engineer", ["Kubernetes", "Docker", "Terraform", "AWS", "Linux", "Python", "CI/CD"], "Manage multi-cluster Kubernetes infrastructure, Terraform modules, and automated CI/CD release pipelines.", "$140,000 - $185,000 / year"),
        ("Software", "Systems & C++ Software Engineer", ["C++", "Linux", "Multithreading / Concurrency", "DSA", "System Design", "Docker"], "Develop high-throughput C++ core storage engines, lock-free concurrency primitives, and Linux networking daemons.", "$155,000 - $210,000 / year"),
        ("Software", "Application Security Engineer", ["Python", "Docker", "Kubernetes", "Linux", "AWS", "REST APIs", "Git"], "Harden cloud-native container workloads, automate vulnerability scanning, and review authentication protocols.", "$140,000 - $185,000 / year"),
        ("AI", "GenAI & RAG Systems Engineer", ["Python", "LLM", "RAG", "LangChain", "FastAPI", "PostgreSQL", "Docker"], "Design production Retrieval-Augmented Generation (RAG) pipelines combining pgvector semantic retrieval, lexical FTS, reranking, and citation grounding.", "$155,000 - $210,000 / year"),
        ("AI", "LLM Applications & Agentic AI Engineer", ["Python", "LLM", "RAG", "LangGraph", "PyTorch", "FastAPI", "Redis"], "Build multi-step agentic workflows with LangGraph tool routing, structured output guardrails, and automated hallucination evals.", "$150,000 - $200,000 / year"),
        ("AI", "Applied NLP & Search Engineer", ["Python", "PyTorch", "NLP", "Transformers", "RAG", "PostgreSQL", "Docker"], "Train dense bi-encoder embeddings and cross-encoder rerankers for hybrid enterprise document retrieval.", "$145,000 - $195,000 / year"),
        ("AI", "Computer Vision & Multimodal AI Engineer", ["Python", "PyTorch", "Computer Vision", "Deep Learning", "Docker", "Kubernetes", "Linux"], "Deploy real-time multimodal perception and visual document understanding models on GPU inference clusters.", "$145,000 - $195,000 / year"),
        ("ML", "Machine Learning Engineer", ["Python", "PyTorch", "Scikit-learn", "SQL", "Docker", "Kubernetes", "AWS"], "Build end-to-end training and online inference pipelines for ranking, personalization, and fraud scoring.", "$145,000 - $190,000 / year"),
        ("ML", "MLOps & Model Serving Engineer", ["Python", "PyTorch", "Docker", "Kubernetes", "AWS", "CI/CD", "Linux"], "Standardize model registry workflows, automated drift monitoring, and low-latency containerized inference endpoints.", "$140,000 - $185,000 / year"),
        ("ML", "Applied ML Research Scientist", ["Python", "PyTorch", "Deep Learning", "Scikit-learn", "NumPy", "SQL"], "Develop probabilistic models, sequence forecasting architectures, and offline/online evaluation benchmarks.", "$155,000 - $205,000 / year"),
        ("Data", "Data Engineer", ["Python", "SQL", "Spark", "Kafka", "Airflow", "PostgreSQL", "AWS", "Docker"], "Build fault-tolerant streaming ingestion with Kafka, distributed Spark transformations, and PostgreSQL data marts.", "$125,000 - $170,000 / year"),
        ("Data", "Data Scientist", ["Python", "SQL", "Pandas", "Scikit-learn", "NumPy", "A/B Testing", "Statistics"], "Lead experimentation design, causal inference studies, and predictive churn/LTV modeling across product lines.", "$130,000 - $175,000 / year"),
        ("Data", "Analytics Engineer & BI Analyst", ["SQL", "Python", "PostgreSQL", "Pandas", "Tableau", "Excel", "Git"], "Model dimensional warehouse tables, optimize analytical SQL queries, and deliver executive KPI dashboards.", "$110,000 - $148,000 / year"),
        ("Quant & Finance", "Quantitative Researcher", ["Python", "C++", "Statistics", "Machine Learning", "NumPy", "Pandas", "SQL"], "Research statistical arbitrage signals, factor models, and portfolio optimization algorithms on tick-level datasets.", "$175,000 - $250,000 / year"),
        ("Quant & Finance", "Quantitative Developer", ["C++", "Python", "Linux", "DSA", "Multithreading / Concurrency", "SQL"], "Engineer ultra-low-latency market data handlers, simulation backtesters, and real-time risk engines.", "$170,000 - $240,000 / year"),
        ("Quant & Finance", "Trading Systems & Risk Analyst", ["Python", "SQL", "PostgreSQL", "Statistics", "Excel", "Linux"], "Build intraday VaR stress-testing pipelines, execution slippage analytics, and automated reconciliation tools.", "$145,000 - $195,000 / year"),
        ("Product & Consulting", "Technical Product Manager", ["SQL", "Python", "System Design", "REST APIs", "A/B Testing", "RAG"], "Own product roadmap, API specifications, and evaluation metrics for AI search and developer platform tools.", "$135,000 - $180,000 / year"),
        ("Product & Consulting", "Technical Solutions Consultant", ["Python", "SQL", "PostgreSQL", "Docker", "REST APIs", "AWS"], "Partner with enterprise engineering teams to architect data integrations, RAG pilots, and cloud deployments.", "$120,000 - $160,000 / year"),
        ("Core Engineering", "Robotics & Autonomy Engineer", ["C++", "Python", "Linux", "Computer Vision", "Git", "Docker"], "Implement sensor fusion, SLAM localization, and real-time motion planning stacks for autonomous mobile robots.", "$130,000 - $175,000 / year"),
        ("Core Engineering", "Embedded Firmware & Systems Engineer", ["C++", "C", "Linux", "Embedded Systems", "Git", "Python"], "Write deterministic bare-metal and RTOS firmware, board bring-up drivers, and hardware-in-the-loop test harnesses.", "$115,000 - $155,000 / year"),
    ]
    tracks = ["", " II", " - Core Platform", " - Applied Systems", " (Mid-Senior)", " - Infrastructure"]
    by_cat: dict[str, list[dict]] = {k: [] for k in CATEGORY_QUOTAS}

    for t_idx, suffix in enumerate(tracks):
        for c_idx, (company, org_type) in enumerate(companies):
            expected_cat, base_role, req_skills, focus, salary = archetypes[(c_idx + t_idx * 5) % len(archetypes)]
            role = f"{base_role}{suffix}"
            picked = list(req_skills)
            rng.shuffle(picked)
            loc = LOCATIONS[(c_idx + t_idx) % len(LOCATIONS)]
            rag_note = (
                " Candidates will also contribute to retrieval-augmented generation (RAG) indexing, chunking, and grounded citation quality."
                if expected_cat == "AI"
                else ""
            )
            skills_line = ", ".join(picked)
            jd_text = (
                f"Company: {company} ({org_type})\n"
                f"Role: {role}\n"
                f"Location: {loc}\n"
                f"Compensation: {salary}\n\n"
                f"Overview:\n"
                f"{company} is seeking a {role} to join our {org_type} group. You will {focus[0].lower()}{focus[1:]}{rag_note}\n\n"
                f"Key Responsibilities:\n"
                f"- Design, implement, and test production services with strong observability and SLA reliability.\n"
                f"- Collaborate across engineering, data, and product teams on architecture and performance tuning.\n\n"
                f"Required Qualifications:\n"
                f"- Hands-on proficiency with: {skills_line}.\n"
                f"- B.S./B.Tech or M.S. in Computer Science, Engineering, or related quantitative discipline.\n"
            )
            extracted = extract_skills(jd_text)
            if len(extracted) < 3:
                continue
            cat, sub = classify_profile(role, role, jd_text)
            if cat not in by_cat:
                cat = expected_cat
            by_cat[cat].append(
                {
                    "company_name": company,
                    "role": role,
                    "clean_text": jd_text,
                    "location": loc,
                    "package_info": salary,
                    "eligibility": "B.S./B.Tech or M.S. in CS, Engineering, or related quantitative field.",
                    "org_type": org_type,
                    "profile_cat": cat,
                    "sub_profile": sub,
                    "skills": extracted,
                }
            )
    return by_cat


def main() -> None:
    db_url = os.getenv("DATABASE_URL", "").strip()
    if not db_url:
        raise RuntimeError("DATABASE_URL is not set in .env")
    reset = "--reset" in sys.argv

    print("Connecting to Neon Postgres...", flush=True)
    with connect_db(db_url) as conn:
        conn.execute("CREATE EXTENSION IF NOT EXISTS vector;")
        conn.commit()
    init_app_tables()

    hf_buckets = {k: [] for k in CATEGORY_QUOTAS}
    try:
        hf_buckets = load_hf_candidates(max_per_cat=10)
        hf_total = sum(len(v) for v in hf_buckets.values())
        print(f"Filtered {hf_total} high-signal multi-field JDs from Hugging Face.", flush=True)
    except Exception as exc:
        print(f"Hugging Face load skipped ({exc}); using curated multi-field generator.", flush=True)

    curated_buckets = build_curated_pool()
    final_jds: list[dict] = []
    seen_keys: set[tuple[str, str]] = set()
    cat_counts: dict[str, int] = {k: 0 for k in CATEGORY_QUOTAS}

    for cat, quota in CATEGORY_QUOTAS.items():
        for pool in (hf_buckets.get(cat, []), curated_buckets.get(cat, [])):
            for item in pool:
                if cat_counts[cat] >= quota:
                    break
                k = (item["company_name"].strip().lower(), item["role"].strip().lower())
                if k in seen_keys:
                    continue
                seen_keys.add(k)
                final_jds.append(item)
                cat_counts[cat] += 1

    with connect_db(db_url) as conn:
        if reset:
            conn.execute("TRUNCATE TABLE rag_chunks, rag_cache, proforma_index, proformas RESTART IDENTITY CASCADE;")
            conn.commit()
            print("Truncated old proformas, index, chunks, and cache.", flush=True)

        existing_rows = conn.execute("SELECT id, company_name, role FROM proformas").fetchall()
        db_seen = {((r["company_name"] or "").strip().lower(), (r["role"] or "").strip().lower()) for r in existing_rows}
        next_id = max((int(r["id"]) for r in existing_rows), default=0) + 1
        inserted = 0

        for item in final_jds:
            company = item["company_name"].strip()
            role = item["role"].strip()
            if (company.lower(), role.lower()) in db_seen:
                continue
            db_seen.add((company.lower(), role.lower()))
            clean_text = item["clean_text"]
            skills = item["skills"]
            cat = item["profile_cat"]
            sub = item["sub_profile"]
            pkg = item["package_info"]
            elig = item["eligibility"]
            has_ai = 1 if AI_TERMS_RE.search(clean_text) else 0
            raw_payload = {
                "company_name": company,
                "role": role,
                "tentative_job_location": item["location"],
                "type_of_org": item["org_type"],
                "skill_set": ", ".join(skills),
                "cost_to_company": pkg,
                "additional_eligibility": elig,
                "job_description": clean_text,
            }
            row_id = next_id
            next_id += 1
            conn.execute(
                "INSERT INTO proformas (id, company_name, role, profile, package_info, eligibility, clean_text, has_ai_terms, raw_json, drive_urls, drive_jd_text, drive_needs_ocr) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                (row_id, company, role, cat, pkg, elig, clean_text, has_ai, json.dumps(raw_payload, ensure_ascii=False), "[]", "", 0),
            )
            conn.execute(
                "INSERT INTO proforma_index (proforma_id, profile_category, sub_profile, skills_json) VALUES (%s, %s, %s, %s)",
                (row_id, cat, sub, json.dumps(skills)),
            )
            inserted += 1
        conn.commit()

    print(f"Seeded {inserted} balanced multi-field JDs | Breakdown: {cat_counts}", flush=True)


if __name__ == "__main__":
    main()