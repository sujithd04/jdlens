"""Seed public/open-source or synthetic tech job descriptions into Neon Postgres.

Usage:
    python backend/scripts/seed_public_jds.py
"""

from __future__ import annotations

import html
import json
import os
import random
import re
import sys
from pathlib import Path

from dotenv import load_dotenv
import psycopg
from psycopg.rows import dict_row

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.app.db import init_app_tables  # noqa: E402
from backend.app.services.skills import classify_profile, extract_skills  # noqa: E402

load_dotenv(REPO_ROOT / ".env")
load_dotenv()

TARGET_LIMIT = 200
SYNTHETIC_COUNT = 150

TAG_RE = re.compile(r"<[^>]+>")
TECH_FILTER_RE = re.compile(
    r"\b(?:software|engineer|developer|data|machine learning|ml|ai|genai|llm|"
    r"backend|frontend|full[\s-]?stack|devops|cloud|sre|platform|security|"
    r"python|java|c\+\+|golang|rust|react|typescript|kubernetes|docker|"
    r"sql|analytics|scientist|quant|product manager|architect)\b",
    re.I,
)
AI_TERMS_RE = re.compile(
    r"\b(?:ai|artificial intelligence|machine learning|deep learning|llm|rag|"
    r"genai|generative ai|pytorch|tensorflow|nlp|computer vision|transformers|"
    r"langchain|langgraph|vector database|embeddings)\b",
    re.I,
)
SALARY_RE = re.compile(
    r"(?:\$\s?\d{2,3}(?:,\d{3})*(?:\s*[-–to]+\s*\$?\d{2,3}(?:,\d{3})*)?(?:\s*/\s*(?:yr|year))?|"
    r"\d{1,2}(?:\.\d+)?\s*[-–to]+\s*\d{1,2}(?:\.\d+)?\s*LPA|\b\d{1,2}(?:\.\d+)?\s*LPA\b)",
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
    "AI": "$145,000 - $195,000 / year",
    "ML": "$140,000 - $185,000 / year",
    "Software": "$125,000 - $175,000 / year",
    "Data": "$115,000 - $160,000 / year",
    "Quant & Finance": "$160,000 - $230,000 / year",
    "Product & Consulting": "$130,000 - $175,000 / year",
    "Core Engineering": "$110,000 - $150,000 / year",
    "Other": "$105,000 - $145,000 / year",
}


def clean_text_block(text: str) -> str:
    if not text:
        return ""
    cleaned = html.unescape(TAG_RE.sub(" ", str(text)))
    cleaned = re.sub(r"[ \t]+", " ", cleaned)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


def extract_salary(text: str, category: str) -> str:
    match = SALARY_RE.search(text or "")
    if match:
        return match.group(0).strip()
    return SALARY_BY_CATEGORY.get(category, "$115,000 - $155,000 / year")


def load_hf_jds(limit: int = TARGET_LIMIT) -> list[dict]:
    """Loads up to `limit` diverse tech JDs from jacob-hugging-face/job-descriptions."""
    from datasets import load_dataset  # type: ignore

    ds = load_dataset("jacob-hugging-face/job-descriptions", split="train")
    tech_rows: list[dict] = []
    other_rows: list[dict] = []
    seen_keys: set[tuple[str, str]] = set()

    for item in ds:
        company = clean_text_block(item.get("company_name") or "") or "OpenTech Corp"
        role = clean_text_block(item.get("position_title") or "") or "Software Engineer"
        jd_text = clean_text_block(item.get("job_description") or "")
        if len(jd_text) < 120:
            continue

        dedup_key = (company.lower(), role.lower())
        if dedup_key in seen_keys:
            continue
        seen_keys.add(dedup_key)

        record = {
            "company_name": company[:160],
            "role": role[:160],
            "clean_text": jd_text[:12000],
            "location": random.choice(LOCATIONS),
            "eligibility": "Bachelor's/Master's in CS, Engineering, or equivalent practical experience.",
        }

        if TECH_FILTER_RE.search(f"{role} {jd_text[:600]}"):
            tech_rows.append(record)
        else:
            other_rows.append(record)

        if len(tech_rows) >= limit:
            break

    combined = tech_rows[:limit]
    if len(combined) < limit:
        combined.extend(other_rows[: limit - len(combined)])
    return combined


def generate_synthetic_jds(count: int = SYNTHETIC_COUNT) -> list[dict]:
    """Generates `count` realistic synthetic tech/SWE/AI/ML/Data JDs as fallback."""
    rng = random.Random(42)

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
    ]

    archetypes = [
        {
            "role": "Backend Software Engineer",
            "skills": ["Python", "FastAPI", "PostgreSQL", "Docker", "Kubernetes", "Redis", "REST APIs"],
            "focus": "Design and scale low-latency microservices, high-throughput REST APIs, and distributed caching layers.",
            "salary": "$130,000 - $175,000 / year",
            "eligibility": "B.S./B.Tech in Computer Science or related field; strong DSA and system design fundamentals.",
        },
        {
            "role": "AI / GenAI Engineer",
            "skills": ["Python", "PyTorch", "LLM", "RAG", "LangChain", "FastAPI", "PostgreSQL", "Docker"],
            "focus": "Build production retrieval-augmented generation (RAG) pipelines, hybrid vector search, and LLM evaluation harnesses.",
            "salary": "$150,000 - $205,000 / year",
            "eligibility": "Experience with transformer architectures, embedding models, and production Python backends.",
        },
        {
            "role": "Machine Learning Engineer",
            "skills": ["Python", "PyTorch", "Scikit-learn", "SQL", "Docker", "Kubernetes", "AWS"],
            "focus": "Train, fine-tune, and deploy ranking, recommendation, and forecasting models at scale with automated CI/CD.",
            "salary": "$145,000 - $190,000 / year",
            "eligibility": "B.S./M.S. in CS, ML, or Statistics; strong foundation in supervised learning and MLOps.",
        },
        {
            "role": "Full Stack Software Engineer",
            "skills": ["TypeScript", "React", "Node.js", "PostgreSQL", "Tailwind", "Docker", "REST APIs"],
            "focus": "Own end-to-end product features across modern React interfaces and resilient API backends.",
            "salary": "$125,000 - $165,000 / year",
            "eligibility": "Strong JavaScript/TypeScript fundamentals, relational data modeling, and UI performance tuning.",
        },
        {
            "role": "Data Engineer",
            "skills": ["Python", "SQL", "Spark", "Kafka", "Airflow", "PostgreSQL", "AWS", "Docker"],
            "focus": "Architect streaming and batch ETL/ELT pipelines, data lakehouse tables, and automated data quality checks.",
            "salary": "$125,000 - $170,000 / year",
            "eligibility": "Proficiency in SQL optimization, distributed data processing, and cloud data warehouses.",
        },
        {
            "role": "Data Scientist / Product Analyst",
            "skills": ["Python", "SQL", "Pandas", "Scikit-learn", "A/B Testing", "Tableau"],
            "focus": "Partner with product teams on experimentation, causal inference, funnel diagnostics, and predictive modeling.",
            "salary": "$115,000 - $155,000 / year",
            "eligibility": "Strong statistical reasoning, SQL fluency, and experience communicating insights to stakeholders.",
        },
        {
            "role": "Platform / DevOps Engineer (SRE)",
            "skills": ["Kubernetes", "Docker", "Terraform", "AWS", "Linux", "Python", "CI/CD", "Prometheus"],
            "focus": "Automate multi-region Kubernetes clusters, observability stacks, and zero-downtime deployment pipelines.",
            "salary": "$135,000 - $180,000 / year",
            "eligibility": "Hands-on Linux internals, Infrastructure-as-Code, and incident response experience.",
        },
        {
            "role": "Systems / C++ Software Engineer",
            "skills": ["C++", "Linux", "Multithreading / Concurrency", "DSA", "System Design", "Python"],
            "focus": "Optimize memory-bound and latency-critical core engines, lock-free queues, and network protocols.",
            "salary": "$155,000 - $210,000 / year",
            "eligibility": "Deep knowledge of modern C++ (C++17/20), OS internals, and profiling tools.",
        },
        {
            "role": "Quantitative Developer",
            "skills": ["C++", "Python", "Linux", "DSA", "Multithreading / Concurrency", "SQL"],
            "focus": "Develop ultra-low-latency market data feeds, backtesting engines, and execution infrastructure.",
            "salary": "$175,000 - $245,000 / year",
            "eligibility": "Strong algorithms, numerical computing, and systems programming background.",
        },
        {
            "role": "Technical Product Manager",
            "skills": ["SQL", "Python", "System Design", "REST APIs", "A/B Testing"],
            "focus": "Define roadmap, API contracts, and success metrics for developer-facing platform and AI workflows.",
            "salary": "$135,000 - $180,000 / year",
            "eligibility": "Engineering or analytical background with experience shipping B2B/developer products.",
        },
    ]

    levels = ["", " II", " (Early Career)", " — Core Platform", " — Applied Systems"]
    records: list[dict] = []
    idx = 0
    while len(records) < count:
        company, org_type = companies[idx % len(companies)]
        arch = archetypes[(idx // len(companies)) % len(archetypes)]
        level = levels[(idx // (len(companies) * len(archetypes))) % len(levels)]
        role = f"{arch['role']}{level}"
        location = LOCATIONS[idx % len(LOCATIONS)]
        picked_skills = list(arch["skills"])
        rng.shuffle(picked_skills)

        jd_text = (
            f"Company: {company} ({org_type})\n"
            f"Role: {role}\n"
            f"Location: {location}\n"
            f"Compensation: {arch['salary']}\n\n"
            f"About the Role:\n"
            f"{company} is hiring a {role} to join our {org_type} engineering group. "
            f"You will {arch['focus'][0].lower()}{arch['focus'][1:]}\n\n"
            f"Key Responsibilities:\n"
            f"- Collaborate with cross-functional engineers to ship reliable, well-tested production systems.\n"
            f"- Participate in architecture reviews, code reviews, and performance benchmarking.\n"
            f"- Monitor service reliability, latency SLAs, and cost efficiency.\n\n"
            f"Required Skills & Qualifications:\n"
            f"- Core stack: {', '.join(picked_skills)}.\n"
            f"- {arch['eligibility']}\n"
        )

        records.append(
            {
                "company_name": company,
                "role": role,
                "clean_text": jd_text,
                "location": location,
                "package_info": arch["salary"],
                "eligibility": arch["eligibility"],
                "org_type": org_type,
            }
        )
        idx += 1

    return records


def main() -> None:
    db_url = os.getenv("DATABASE_URL", "").strip()
    if not db_url:
        raise RuntimeError("DATABASE_URL is not set. Add it to .env before running this script.")

    print("Ensuring PostgreSQL schema tables exist...", flush=True)
    with psycopg.connect(db_url) as conn:
        conn.execute("CREATE EXTENSION IF NOT EXISTS vector;")
        conn.commit()
    init_app_tables()

    source_label = "Hugging Face (jacob-hugging-face/job-descriptions)"
    try:
        jds = load_hf_jds(TARGET_LIMIT)
        if not jds:
            raise ValueError("Dataset returned 0 valid rows.")
        print(f"Loaded {len(jds)} JDs from {source_label}.", flush=True)
    except Exception as exc:
        source_label = f"Built-in synthetic generator ({SYNTHETIC_COUNT} JDs)"
        print(f"Hugging Face dataset unavailable ({exc}); using {source_label}.", flush=True)
        jds = generate_synthetic_jds(SYNTHETIC_COUNT)

    inserted = 0
    skipped = 0

    with psycopg.connect(db_url, row_factory=dict_row, prepare_threshold=None) as conn:
        existing_rows = conn.execute(
            "SELECT id, company_name, role FROM proformas"
        ).fetchall()
        existing_keys = {
            ((r["company_name"] or "").strip().lower(), (r["role"] or "").strip().lower())
            for r in existing_rows
        }
        next_id = max((int(r["id"]) for r in existing_rows), default=0) + 1

        for item in jds:
            company = item["company_name"].strip()
            role = item["role"].strip()
            dedup_key = (company.lower(), role.lower())
            if dedup_key in existing_keys:
                skipped += 1
                continue

            clean_text = item["clean_text"]
            skills = extract_skills(clean_text)
            profile_cat, sub_profile = classify_profile(role, role, clean_text)
            package_info = item.get("package_info") or extract_salary(clean_text, profile_cat)
            eligibility = item.get("eligibility") or "Bachelor's/Master's degree or equivalent practical experience."
            has_ai = 1 if AI_TERMS_RE.search(clean_text) else 0

            raw_payload = {
                "company_name": company,
                "role": role,
                "tentative_job_location": item.get("location", "Remote"),
                "type_of_org": item.get("org_type", "Technology"),
                "skill_set": ", ".join(skills),
                "cost_to_company": package_info,
                "additional_eligibility": eligibility,
                "job_description": clean_text,
            }

            row_id = next_id
            next_id += 1
            existing_keys.add(dedup_key)

            conn.execute(
                """
                INSERT INTO proformas (
                    id, company_name, role, profile, package_info,
                    eligibility, clean_text, has_ai_terms, raw_json,
                    drive_urls, drive_jd_text, drive_needs_ocr
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (id) DO NOTHING
                """,
                (
                    row_id,
                    company,
                    role,
                    profile_cat,
                    package_info,
                    eligibility,
                    clean_text,
                    has_ai,
                    json.dumps(raw_payload, ensure_ascii=False),
                    "[]",
                    "",
                    0,
                ),
            )

            conn.execute(
                """
                INSERT INTO proforma_index (
                    proforma_id, profile_category, sub_profile, skills_json
                )
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (proforma_id) DO UPDATE SET
                    profile_category = EXCLUDED.profile_category,
                    sub_profile = EXCLUDED.sub_profile,
                    skills_json = EXCLUDED.skills_json
                """,
                (
                    row_id,
                    profile_cat,
                    sub_profile,
                    json.dumps(skills),
                ),
            )
            inserted += 1

        conn.commit()

    print("\n=== JDLens Public JD Seed Complete ===", flush=True)
    print(f"Source   : {source_label}", flush=True)
    print(f"Inserted : {inserted} JDs", flush=True)
    print(f"Skipped  : {skipped} duplicates already in DB", flush=True)
    print("\nNext step — generate embeddings and populate rag_chunks:", flush=True)
    print("  python backend/scripts/finish_ingest.py\n", flush=True)


if __name__ == "__main__":
    main()
