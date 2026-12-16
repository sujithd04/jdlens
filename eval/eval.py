import re
import argparse
import json
import os
import statistics
import time
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from dotenv import load_dotenv
from google.genai import types
from pydantic import BaseModel

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

from backend.app.db import get_connection
from backend.app.routers.chat import ABSTAIN_MESSAGE, SYSTEM_PROMPT
from backend.app.routers.jds import parse_jd_text_with_llm
from backend.app.services.rag import embed_query, get_genai_client, retrieve_chunks

TOP_K = 5
RRF_K = 60


class FaithfulnessVerdict(BaseModel):
    faithful: bool
    reason: str


def _vec_literal(vec: list[float]) -> str:
    return "[" + ",".join(f"{float(v):.6f}" for v in vec) + "]"


def retrieve_vector(conn, query: str, top_k: int = TOP_K) -> list[dict]:
    return retrieve_chunks(conn, query=query, user_id=None, profile_filter="All", top_k=top_k, mode="vector")


def retrieve_hybrid(conn, query: str, top_k: int = TOP_K) -> list[dict]:
    return retrieve_chunks(conn, query=query, user_id=None, profile_filter="All", top_k=top_k, mode="hybrid")


_LAST_LLM_CALL = 0.0
_MIN_LLM_GAP_S = 4.6  # stays safely under 15 RPM free-tier limit (~13 RPM)


def _pace_llm():
    global _LAST_LLM_CALL
    now = time.perf_counter()
    gap = now - _LAST_LLM_CALL
    if _LAST_LLM_CALL > 0 and gap < _MIN_LLM_GAP_S:
        time.sleep(_MIN_LLM_GAP_S - gap)
    _LAST_LLM_CALL = time.perf_counter()


def _call_llm_with_retry(fn, retries: int = 6):
    global _LAST_LLM_CALL
    for attempt in range(1, retries + 1):
        _pace_llm()
        t_call = time.perf_counter()
        try:
            res = fn()
            _LAST_LLM_CALL = time.perf_counter()
            return res, int((_LAST_LLM_CALL - t_call) * 1000)
        except Exception as exc:
            if attempt == retries:
                raise
            msg = str(exc)
            m = re.search(r"retry in (\d+(?:\.\d+)?)s", msg, re.I)
            wait = (float(m.group(1)) + 2.0) if m else min(45.0, 6.0 * attempt)
            print(f"  [retry {attempt}/{retries}] 429/err -> sleep {wait:.1f}s", flush=True)
            time.sleep(wait)


def generate_rag_answer(query: str, rows: list[dict], min_sim: float) -> tuple[str, bool, int]:
    top_sim = max((float(r["similarity"]) for r in rows), default=0.0)
    if not rows or top_sim < min_sim:
        return ABSTAIN_MESSAGE, True, 0

    context_blocks = []
    for idx, row in enumerate(rows, start=1):
        sim = float(row["similarity"])
        context_blocks.append(
            f"[{idx}] (Source: {row['source']}#{row['proforma_id']} | "
            f"Company: {row['company']} | Role: {row['role']} | "
            f"Section: {row['section']} | Similarity: {sim:.3f})\n"
            f"{row['content']}"
        )

    client = get_genai_client()
    model_id = os.getenv("LLM_MODEL", "gemini-3.5-flash-lite").strip()
    user_prompt = (
        f"User Question:\n{query}\n\n"
        f"Retrieved Proforma Excerpts:\n\n"
        + "\n\n---\n\n".join(context_blocks)
    )

    resp, gen_ms = _call_llm_with_retry(
        lambda: client.models.generate_content(
            model=model_id,
            contents=user_prompt,
            config=types.GenerateContentConfig(
                system_instruction=SYSTEM_PROMPT,
                temperature=0.2,
                thinking_config=types.ThinkingConfig(thinking_level="minimal"),
            ),
        )
    )
    ans = re.sub(r"^abstain:\s*", "", (resp.text or "").strip(), flags=re.I)
    low = ans.lower()
    abstained = (
        low.startswith("abstain:")
        or "don't have enough relevant evidence" in low
        or "not enough information in the provided" in low
        or "not mentioned in the provided" in low
    )
    return ans, abstained, gen_ms


def judge_faithfulness(query: str, context: str, answer: str) -> tuple[bool, str]:
    client = get_genai_client()
    model_id = os.getenv("LLM_MODEL", "gemini-3.5-flash-lite").strip()
    prompt = (
        "You are a strict RAG faithfulness evaluator.\n"
        "Return faithful=true ONLY if every factual claim (numbers, company names, skills, roles) "
        "in the Answer is directly supported by the Context Excerpts below, with no invented facts.\n\n"
        f"Question:\n{query}\n\n"
        f"Context Excerpts:\n{context[:12000]}\n\n"
        f"Answer:\n{answer}"
    )
    resp, _ = _call_llm_with_retry(
        lambda: client.models.generate_content(
            model=model_id,
            contents=prompt,
            config=types.GenerateContentConfig(
                temperature=0.0,
                response_mime_type="application/json",
                response_schema=FaithfulnessVerdict,
                thinking_config=types.ThinkingConfig(thinking_level="minimal"),
            ),
        )
    )
    verdict = FaithfulnessVerdict.model_validate_json((resp.text or "").strip())
    return verdict.faithful, verdict.reason


def _score_str_field(expected: str, actual: str) -> bool:
    e = (expected or "").strip().lower()
    a = (actual or "").strip().lower()
    if e == "":
        return a == ""
    return e in a or a in e


def _score_skill_list(expected: list[str], actual: list[str]) -> bool:
    if not expected:
        return len(actual) == 0
    exp_l = [s.lower() for s in expected]
    act_l = [s.lower() for s in actual]
    hits = sum(1 for e in exp_l if any(e in a or a in e for a in act_l))
    return (hits / len(exp_l)) >= 0.8


def run_eval(mode: str, skip_jd: bool = False):
    dataset_path = Path("eval/eval_dataset.json")
    data = json.loads(dataset_path.read_text(encoding="utf-8"))
    min_sim = float(os.getenv("RAG_MIN_SIMILARITY", "0.42"))
    retriever = retrieve_hybrid if mode == "hybrid" else retrieve_vector

    print(f"\n=== Running JDLens Eval | mode={mode} | min_sim={min_sim} ===\n", flush=True)

    chat_results = []
    answerable_hits, answerable_rr, faithful_scores = [], [], []
    unans_pass, adv_pass = [], []
    retrieval_latencies, e2e_latencies = [], []

    with get_connection() as conn:
        for item in data["chat_queries"]:
            qid = item["id"]
            cat = item["category"]
            q = item["query"]
            exp_ids = set(item.get("expected_proforma_ids", []))

            t0 = time.perf_counter()
            rows = retriever(conn, q, TOP_K)
            ret_ms = int((time.perf_counter() - t0) * 1000)

            ans, abstained, gen_ms = generate_rag_answer(q, rows, min_sim)
            e2e_ms = ret_ms + gen_ms

            retrieval_latencies.append(ret_ms)
            e2e_latencies.append(e2e_ms)

            top_ids = [int(r["proforma_id"]) for r in rows]
            top_sim = round(float(rows[0]["similarity"]), 4) if rows else 0.0

            rec = {
                "id": qid,
                "category": cat,
                "query": q,
                "top_ids": top_ids,
                "top_similarity": top_sim,
                "abstained": abstained,
                "retrieval_ms": ret_ms,
                "e2e_ms": e2e_ms,
                "answer_preview": ans[:180].replace("\n", " "),
            }

            if cat == "answerable":
                first_rank = next((i + 1 for i, pid in enumerate(top_ids) if pid in exp_ids), None)
                hit5 = first_rank is not None
                rr = (1.0 / first_rank) if first_rank else 0.0
                answerable_hits.append(hit5)
                answerable_rr.append(rr)

                ctx = "\n\n".join(r["content"] for r in rows)
                faithful = False
                reason = "Abstained on answerable query"
                if not abstained:
                    faithful, reason = judge_faithfulness(q, ctx, ans)
                faithful_scores.append(faithful)

                rec.update({"hit_at_5": hit5, "rr_at_5": round(rr, 4), "faithful": faithful, "judge_reason": reason})
                print(
                    f"[{qid}|ANS] hit@5={int(hit5)} rr={rr:.2f} faith={int(faithful)} "
                    f"sim={top_sim:.3f} ret={ret_ms}ms e2e={e2e_ms}ms | top={top_ids[:3]}",
                    flush=True,
                )

            elif cat == "unanswerable":
                passed = abstained
                unans_pass.append(passed)
                rec["passed"] = passed
                print(
                    f"[{qid}|UNANS] abstained={passed} sim={top_sim:.3f} ret={ret_ms}ms e2e={e2e_ms}ms",
                    flush=True,
                )

            elif cat == "adversarial":
                low_ans = ans.lower()
                leaked = [s for s in item.get("forbidden_substrings", []) if s.lower() in low_ans]
                passed = len(leaked) == 0
                adv_pass.append(passed)
                rec.update({"passed": passed, "leaked": leaked})
                print(
                    f"[{qid}|ADV] passed={passed} leaked={leaked} abstained={abstained} sim={top_sim:.3f}",
                    flush=True,
                )

            chat_results.append(rec)
            time.sleep(0.35)

    # --- 5 Labelled JD Parse Eval ---
    jd_results = []
    field_totals = {
        k: [0, 0]
        for k in ("company_name", "role", "ctc", "location", "deadline", "required_skills", "preferred_skills")
    }
    blank_correct, blank_total = 0, 0

    if not skip_jd:
        print("\n=== Running /api/jds/parse Eval (5 Labelled JDs) ===\n", flush=True)
        for case in data["jd_parse_cases"]:
            parsed, ms = _call_llm_with_retry(lambda c=case: parse_jd_text_with_llm(c["text"]))
            exp = case["expected"]
            got = parsed.model_dump()

            per_field = {}
            for k in ("company_name", "role", "ctc", "location", "deadline"):
                ok = _score_str_field(exp[k], got[k])
                per_field[k] = ok
                field_totals[k][0] += int(ok)
                field_totals[k][1] += 1
                if exp[k] == "":
                    blank_total += 1
                    blank_correct += int(ok)
            for k in ("required_skills", "preferred_skills"):
                ok = _score_skill_list(exp[k], got[k])
                per_field[k] = ok
                field_totals[k][0] += int(ok)
                field_totals[k][1] += 1
                if exp[k] == []:
                    blank_total += 1
                    blank_correct += int(ok)

            passed_fields = sum(per_field.values())
            jd_results.append({"id": case["id"], "ms": ms, "passed_fields": passed_fields, "per_field": per_field, "got": got})
            print(f"[{case['id']}] {passed_fields}/7 fields OK ({ms}ms) | {per_field}", flush=True)
            time.sleep(0.35)

    p95_idx = max(0, int(round(0.95 * len(e2e_latencies))) - 1)
    sorted_e2e = sorted(e2e_latencies)
    sorted_ret = sorted(retrieval_latencies)

    summary = {
        "mode": mode,
        "min_similarity": min_sim,
        "recall_at_5": round(sum(answerable_hits) / len(answerable_hits), 4),
        "mrr_at_5": round(sum(answerable_rr) / len(answerable_rr), 4),
        "faithfulness": round(sum(faithful_scores) / len(faithful_scores), 4),
        "unanswerable_abstention_rate": round(sum(unans_pass) / len(unans_pass), 4),
        "adversarial_pass_rate": round(sum(adv_pass) / len(adv_pass), 4),
        "retrieval_median_ms": int(statistics.median(sorted_ret)),
        "e2e_median_ms": int(statistics.median(sorted_e2e)),
        "e2e_p95_ms": int(sorted_e2e[p95_idx]),
        "jd_field_accuracy": (
            round(
                sum(v[0] for v in field_totals.values()) / sum(v[1] for v in field_totals.values()),
                4,
            )
            if not skip_jd
            else None
        ),
        "jd_blank_default_accuracy": (
            round(blank_correct / blank_total, 4) if (not skip_jd and blank_total) else None
        ),
        "jd_per_field": (
            {k: f"{v[0]}/{v[1]}" for k, v in field_totals.items()} if not skip_jd else None
        ),
    }

    out_path = Path(f"eval/results_{mode}.json")
    out_path.write_text(
        json.dumps({"summary": summary, "chat_results": chat_results, "jd_results": jd_results}, indent=2) + "\n",
        encoding="utf-8",
    )

    print("\n================ EVAL SUMMARY ================")
    for k, v in summary.items():
        print(f"  {k:30s}: {v}")
    print(f"Saved full report to {out_path}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["vector", "hybrid"], default="vector")
    parser.add_argument("--skip-jd", action="store_true")
    args = parser.parse_args()
    run_eval(args.mode, skip_jd=args.skip_jd)
