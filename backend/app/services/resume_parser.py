"""Deterministic 1-page PDF resume parser (no LLM, no PII logging)."""

from __future__ import annotations

import io
import re
import pdfplumber
from .skills import extract_skills

MAX_RESUME_BYTES = 2 * 1024 * 1024  # 2 MB
MAX_SKILLS_SECTION_LINES = 15
MAX_SKILLS_SECTION_CHARS = 1200

_INVISIBLE_CHARS_RE = re.compile(r"[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]")
_LEADING_DECOR_RE = re.compile(r"^[\s•\-*·▪▫◦‣\d.)\]]+")
_TRAILING_DECOR_RE = re.compile(r"[\s:\-–—|]+$")
_SPACED_LETTERS_RE = re.compile(r"^(?:[A-Za-z]\s+){2,}[A-Za-z]$")
_BOLD_FONT_RE = re.compile(r"(?:bold|black|heavy|demi|semibold|medi)", re.IGNORECASE)

_SKILLS_HEADING_RE = re.compile(
    r"^(?:technical\s+skills|technical\s+proficiency|tools\s*(?:&|and)\s*technologies|"
    r"tech\s+stack|core\s+competencies|skills)$",
    re.IGNORECASE,
)

_SKILLS_INLINE_HEADING_RE = re.compile(
    r"^(?:technical\s+skills|technical\s+proficiency|tools\s*(?:&|and)\s*technologies|"
    r"tech\s+stack|core\s+competencies|skills)\s*[:\-–]\s*(.+)$",
    re.IGNORECASE,
)

_SKILL_SUBCATEGORY_RE = re.compile(
    r"^(?:programming\s+languages|languages|frameworks(?:\s*(?:&|and)\s*libraries)?|"
    r"libraries(?:\s*(?:&|and)\s*frameworks)?|developer\s+tools|tools(?:\s*(?:&|and)\s*technologies)?|"
    r"technologies|databases?|cloud(?:\s*(?:&|and)\s*devops)?|devops|core\s+cs|"
    r"platforms?|web(?:\s+technologies)?|backend|frontend|ml\s*/?\s*ai|soft\s+skills|"
    r"other\s+tools|testing|operating\s+systems?)\b",
    re.IGNORECASE,
)

_MAJOR_SECTION_RE = re.compile(
    r"^(?:projects?|key\s+projects?|academic\s+projects?|technical\s+projects?|"
    r"course\s+projects?|major\s+projects?|experience|work\s+experience|internships?|"
    r"relevant\s+coursework|coursework|key\s+courses?|courses?\s+undertaken|"
    r"education|academic\s+qualifications?|achievements?|scholastic\s+achievements?|"
    r"academic\s+achievements?|awards?|honors?|positions?\s+of\s+responsibility|"
    r"por|leadership|responsibilities|extra[- ]?curricular(?:\s+activities)?|"
    r"co[- ]?curricular(?:\s+activities)?|activities|certifications?|publications?|"
    r"workshops?|clubs?|hobbies|interests|spoken\s+languages|natural\s+languages|"
    r"additional\s+information|miscellaneous|summary|profile|objective|"
    r"references|declaration)$",
    re.IGNORECASE,
)


def _normalize_heading_candidate(text: str) -> str:
    cleaned = _INVISIBLE_CHARS_RE.sub("", text or "").replace("\xa0", " ")
    cleaned = " ".join(cleaned.split())
    cleaned = _LEADING_DECOR_RE.sub("", cleaned)
    cleaned = _TRAILING_DECOR_RE.sub("", cleaned).strip()
    if _SPACED_LETTERS_RE.match(cleaned):
        cleaned = cleaned.replace(" ", "")
    return cleaned


def _extract_horizontal_rules(page) -> list[tuple[float, float, float]]:
    """Returns horizontal rule lines as (top_y, x0, x1) from page.lines and thin page.rects."""
    rules: list[tuple[float, float, float]] = []
    try:
        for ln in page.lines or []:
            x0 = float(ln.get("x0") or 0.0)
            x1 = float(ln.get("x1") or 0.0)
            top = float(ln.get("top") or 0.0)
            bottom = float(ln.get("bottom") or 0.0)
            width = abs(x1 - x0)
            height = abs(bottom - top)
            if height <= 3.5 and width >= 40.0:
                rules.append((top, min(x0, x1), max(x0, x1)))
    except Exception:
        pass
    try:
        for rect in page.rects or []:
            x0 = float(rect.get("x0") or 0.0)
            x1 = float(rect.get("x1") or 0.0)
            top = float(rect.get("top") or 0.0)
            bottom = float(rect.get("bottom") or 0.0)
            width = abs(x1 - x0)
            height = abs(bottom - top)
            if height <= 3.5 and width >= 40.0:
                rules.append((top, min(x0, x1), max(x0, x1)))
    except Exception:
        pass
    return rules


def _has_underline(bottom: float, x0: float, x1: float, rules: list[tuple[float, float, float]]) -> bool:
    for ry, rx0, rx1 in rules:
        if -2.0 <= (ry - bottom) <= 8.0 and rx1 >= x0 - 10.0 and rx0 <= x1 + 10.0:
            return True
    return False


def _extract_ordered_lines(page) -> list[dict]:
    """Extracts reading-order lines via pdfplumber words grouped by line top (~3pt)."""
    rules = _extract_horizontal_rules(page)
    try:
        words = page.extract_words(extra_attrs=["fontname", "size"]) or []
    except Exception:
        words = []

    buckets: dict[float, list[dict]] = {}
    for w in words:
        wtxt = _INVISIBLE_CHARS_RE.sub("", w.get("text") or "").replace("\xa0", " ").strip()
        if not wtxt:
            continue
        top = float(w.get("top") or 0.0)
        bucket_key = round(top / 3.0) * 3.0
        buckets.setdefault(bucket_key, []).append(w)

    raw_lines: list[dict] = []
    for bucket_key in sorted(buckets.keys()):
        line_words = sorted(buckets[bucket_key], key=lambda item: float(item.get("x0") or 0.0))
        text_parts: list[str] = []
        max_size = 0.0
        bold_chars = 0
        total_chars = 0
        x0 = float(line_words[0].get("x0") or 0.0)
        x1 = max(float(w.get("x1") or 0.0) for w in line_words)
        y0 = min(float(w.get("top") or 0.0) for w in line_words)
        y1 = max(float(w.get("bottom") or 0.0) for w in line_words)

        for w in line_words:
            wtxt = _INVISIBLE_CHARS_RE.sub("", w.get("text") or "").replace("\xa0", " ").strip()
            if not wtxt:
                continue
            text_parts.append(wtxt)
            sz = float(w.get("size") or 0.0)
            if sz > max_size:
                max_size = sz
            n_chars = len(wtxt)
            total_chars += n_chars
            fontname = str(w.get("fontname") or "")
            if _BOLD_FONT_RE.search(fontname):
                bold_chars += n_chars

        full_line = " ".join(text_parts).strip()
        if not full_line:
            continue
        is_bold = total_chars > 0 and (bold_chars / total_chars) >= 0.6
        is_all_caps = full_line.isupper() and any(c.isalpha() for c in full_line)
        has_rule = _has_underline(y1, x0, x1, rules)
        raw_lines.append(
            {
                "text": full_line,
                "x0": x0,
                "y0": y0,
                "x1": x1,
                "y1": y1,
                "size": max_size,
                "is_bold": is_bold,
                "is_all_caps": is_all_caps,
                "has_rule": has_rule,
                "underlined": has_rule,
            }
        )

    return raw_lines


def _is_subcategory_label(raw_line: str) -> bool:
    norm = _normalize_heading_candidate(raw_line)
    if ":" in raw_line:
        prefix = raw_line.split(":", 1)[0].strip()
        if _SKILL_SUBCATEGORY_RE.match(_normalize_heading_candidate(prefix)):
            return True
    return bool(_SKILL_SUBCATEGORY_RE.match(norm))


def _is_stop_heading(line_info: dict, start_style: dict) -> bool:
    raw = line_info["text"]
    if _is_subcategory_label(raw):
        return False

    # Inline "Label: value, value" is not a standalone section heading unless it's a major section prefix
    norm = _normalize_heading_candidate(raw)
    if not norm:
        return False

    # (a) Expanded section-heading regex (whole-line match)
    if ":" not in raw and _MAJOR_SECTION_RE.match(norm):
        return True
    if raw.rstrip().endswith(":") and _MAJOR_SECTION_RE.match(norm):
        return True

    # (b) Heading-style match: short standalone line (1-6 words, no trailing comma/period)
    words = norm.split()
    if 1 <= len(words) <= 6 and not raw.rstrip().endswith((",", ".")) and ":" not in raw:
        size_ok = line_info["size"] >= (start_style["size"] - 0.5)
        style_match = (
            (start_style["is_bold"] and line_info["is_bold"])
            or (start_style["is_all_caps"] and line_info["is_all_caps"])
            or line_info["underlined"]
        )
        if size_ok and style_match:
            return True

    return False


def _slice_technical_skills_section(lines: list[dict]) -> tuple[str, bool, bool]:
    if not lines:
        return "", False, False

    capturing = False
    captured: list[str] = []
    start_style: dict = {"size": 0.0, "is_bold": False, "is_all_caps": False}

    for ln in lines:
        raw = ln["text"]
        norm = _normalize_heading_candidate(raw)

        if not capturing:
            if _SKILLS_HEADING_RE.match(norm):
                capturing = True
                start_style = {
                    "size": ln["size"],
                    "is_bold": ln["is_bold"],
                    "is_all_caps": ln["is_all_caps"],
                }
                continue
            inline_m = _SKILLS_INLINE_HEADING_RE.match(raw)
            if inline_m:
                capturing = True
                start_style = {
                    "size": ln["size"],
                    "is_bold": ln["is_bold"],
                    "is_all_caps": ln["is_all_caps"],
                }
                rest = inline_m.group(1).strip()
                if rest:
                    captured.append(rest)
                continue
        else:
            if _is_stop_heading(ln, start_style):
                break
            captured.append(raw)

    if not capturing:
        return "", False, False

    joined = "\n".join(captured).strip()
    exceeds_cap = (
        len(captured) > MAX_SKILLS_SECTION_LINES
        or len(joined) > MAX_SKILLS_SECTION_CHARS
    )
    return joined, True, exceeds_cap


def parse_resume_pdf(pdf_bytes: bytes) -> dict:
    """Validates a 1-page PDF and deterministically extracts Technical Skills."""
    if not pdf_bytes:
        raise ValueError("Uploaded PDF file is empty.")
    if len(pdf_bytes) > MAX_RESUME_BYTES:
        raise ValueError("PDF exceeds the 2 MB size limit.")
    if not pdf_bytes.startswith(b"%PDF-"):
        raise ValueError("Invalid PDF file (missing %PDF- header).")

    try:
        with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
            page_count = len(pdf.pages)
            if page_count == 0:
                raise ValueError("PDF contains 0 pages.")
            if page_count > 1:
                raise ValueError(
                    f"Resume must be 1 page (uploaded PDF has {page_count} pages)."
                )

            ordered_lines = _extract_ordered_lines(pdf.pages[0])
            full_text = "\n".join(ln["text"] for ln in ordered_lines).strip()
    except ValueError:
        raise
    except Exception as exc:
        msg = str(exc).lower()
        if "password" in msg or "encrypt" in msg:
            raise ValueError(
                "Encrypted or password-protected PDFs are not supported."
            ) from exc
        raise ValueError("Could not read PDF file (corrupt or unsupported).") from exc

    is_scanned = not bool(full_text.strip())
    tech_skills_text, section_found, section_oversized = _slice_technical_skills_section(
        ordered_lines
    )
    extracted_skills = extract_skills(tech_skills_text) if tech_skills_text else []

    return {
        "page_count": page_count,
        "full_text": full_text,
        "tech_skills_text": tech_skills_text,
        "extracted_skills": extracted_skills,
        "is_scanned": is_scanned,
        "section_found": section_found,
        "section_oversized": section_oversized,
    }
