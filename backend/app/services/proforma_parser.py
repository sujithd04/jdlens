"""Decoupled parser for proforma and custom JD metadata tags.

Extracts normalized CTC/Base (INR annual LPA only), currency, period,
review flags, location tag, minimum CGPA, and role tags.
"""

from __future__ import annotations

import html
import json
import re
from typing import Any

_INVISIBLE_CHARS_RE = re.compile(r"[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]")

_EMPTY_PLACEHOLDERS = frozenset(
    {
        "",
        "-",
        "--",
        "n/a",
        "na",
        "nil",
        "none",
        "not applicable",
        "not disclosed",
        "undisclosed",
        "tbd",
        "to be decided",
        "to be disclosed",
        "as per industry standards",
        "competitive",
        "null",
    }
)

_ATTACHED_IMAGE_RE = re.compile(
    r"\b(?:attached\s+image|see\s+attached|as\s+mentioned\s+in\s+(?:the\s+)?(?:attached|image|jd|pdf)|refer\s+(?:to\s+)?(?:attached|image))\b",
    re.IGNORECASE,
)

_UNDISCLOSED_RE = re.compile(
    r"\b(?:not\s+disclosed|undisclosed|to\s+be\s+(?:decided|disclosed)|tbd|as\s+per\s+industry\s+standards)\b",
    re.IGNORECASE,
)

# Clauses that mention allowances/per-diem/travel stipends rather than main CTC
_PERK_ALLOWANCE_CLAUSE_RE = re.compile(
    r"(?:per\s+diem(?:\s+allowance)?|travel\s+allowance|stipend\s+travel|global\s+travel|relocation\s+allowance|daily\s+allowance)"
    r"[^.;|\n]{0,80}",
    re.IGNORECASE,
)

_CURRENCY_USD_RE = re.compile(r"\bUSD\b|\bUS\s*\$|\$(?=\s*\d)", re.IGNORECASE)
_CURRENCY_JPY_RE = re.compile(r"\bJPY\b|¥|\bYen\b", re.IGNORECASE)
_CURRENCY_SGD_RE = re.compile(r"\bSGD\b|\bS\$\s*(?=\d)", re.IGNORECASE)
_CURRENCY_EUR_RE = re.compile(r"\bEUR\b|€", re.IGNORECASE)
_CURRENCY_GBP_RE = re.compile(r"\bGBP\b|£", re.IGNORECASE)
_CURRENCY_OTHER_RE = re.compile(
    r"\b(?:AED|CHF|CAD|AUD|SEK|KRW|HKD|TWD)\b",
    re.IGNORECASE,
)
_CURRENCY_INR_RE = re.compile(
    r"\b(?:INR|Rs\.?|LPA|Lakhs?|Lacs?|Crores?|Cr)\b|₹",
    re.IGNORECASE,
)

_FOREIGN_AMT_PAT = (
    r"(?:USD|US\s*\$|\$|JPY|¥|SGD|S\$|EUR|€|GBP|£|AED|CHF|CAD|AUD)\s*"
    r"\d[\d,]*(?:\.\d+)?(?:\s*[kKmM]|\s*(?:lakh|million)\s*yen)?"
)
_FOREIGN_TOTAL_CTC_RE = re.compile(
    rf"\b(?:total\s+ctc|total\s+compensation|annual\s+ctc|ctc\s*\(foreign\)|total)\s*[:\-–]?\s*({_FOREIGN_AMT_PAT})",
    re.IGNORECASE,
)
_FOREIGN_CTC_PHRASE_RE = re.compile(
    rf"(?:(?:t?ctc|compensation|salary)\s*[:\-–]?\s*)?({_FOREIGN_AMT_PAT})",
    re.IGNORECASE,
)

_MONTHLY_RE = re.compile(
    r"(?:\bper\s+month\b|/\s*month\b|/\s*mo\b|\bp\.m\.?\b|\bmonthly\b|\bstipend\b)"
    r"|(?:\d[\d,]*(?:\.\d+)?\s*(?:k|lakh|lac|l)?\s*pm\b)",
    re.IGNORECASE,
)
_ANNUAL_RE = re.compile(
    r"\b(?:lpa|per\s+annum|p\.a\.|/\s*annum|annual(?:ly)?|ctc|cost\s+to\s+company)\b",
    re.IGNORECASE,
)

_MULTI_TIER_RE = re.compile(
    r"\b(?:b\.?\s*tech|m\.?\s*tech|dual\s+degree|b\.?\s*s\.?|m\.?\s*s\.?|ph\.?\s*d|mba|b\.?\s*des|m\.?\s*des)\b",
    re.IGNORECASE,
)

# Empty boilerplate bonus labels (e.g. "Joining Bonus: NA", "Relocation Bonus: 0")
_EMPTY_BONUS_LABEL_RE = re.compile(
    r"\b(?:joining|relocation|retention|performance|sign[- ]?on|variable)\s*(?:bonus|pay|component)?\s*[:\-–]?\s*"
    r"(?:n/?a|nil|none|not\s+applicable|-+|0+(?:\.0+)?)\b",
    re.IGNORECASE,
)

_AMBIGUOUS_COMP_RE = re.compile(
    r"\b(?:esops?|rsu|stocks?|stock\s+grant|equity|up\s+to|upto)\b",
    re.IGNORECASE,
)

# Sub-components that must NOT become standalone CTC min/max candidates
_NON_CTC_COMPONENT_RE = re.compile(
    r"(?:[+&,/\s]*)\b(?:variable\s+(?:pay|compensation|bonus)|joining\s+bonus|relocation\s+(?:bonus|allowance)|"
    r"retention\s+bonus|performance\s+bonus|sign[- ]?on(?:\s+bonus)?|yearly\s+cash\s+bonus|"
    r"esops?|rsu|stock\s+grant|base|gross|take[- ]?home|in[- ]?hand)\b"
    r"\s*[:\-–]?\s*(?:₹|rs\.?|inr)?\s*\d[\d,]*(?:\.\d+)?\s*(?:lpa|lakhs?|lacs?|cr|crores?|l|k)?\b",
    re.IGNORECASE,
)

_EXPLICIT_CTC_PHRASE_RE = re.compile(
    r"(?:\b(?:total\s+ctc(?:\s+for\s+1\s+year)?|total\s+compensation|target\s+year[- ]?one\s+compensation|"
    r"annual\s+ctc|t?ctc|cost\s+to\s+company|total\s+package|total)\b)"
    r"\s*(?:is|of|:|-|–)?\s*([^\n\r;|]{1,80})",
    re.IGNORECASE,
)

_RANGE_RE = re.compile(
    r"(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(?:lpa|lakhs?|lacs?|l|cr|crores?|k)?\s*"
    r"(?:-|–|to)\s*"
    r"(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(lpa|lakhs?|lacs?|l|cr|crores?|k)?\b",
    re.IGNORECASE,
)

_SINGLE_UNIT_RE = re.compile(
    r"(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(lpa|lakhs?(?:\s+per\s+annum)?|lacs?(?:\s+p\.a\.)?|cr|crores?|l|k)\b",
    re.IGNORECASE,
)

_RAW_RUPEE_RE = re.compile(
    r"(?:₹|rs\.?|inr)?\s*(\d{1,3}(?:,\d{2,3})+|\d{6,8})(?:\.\d+)?\b",
    re.IGNORECASE,
)

# Explicit Base/Fixed only (never Gross or Take-Home)
_BASE_EXPLICIT_RE = re.compile(
    r"\b(?:annual\s+)?(?:base(?:\s+(?:salary|pay|ctc|component))?|fixed\s+(?:salary|pay|ctc|component))\b"
    r"\s*(?:is|of|:|-|–)?\s*([^\n\r;|]{1,60})",
    re.IGNORECASE,
)

_CTC_LABEL_RE = re.compile(
    r"\b(?:annual\s+|total\s+)?(?:t?ctc|cost\s+to\s+company|total\s+package|compensation|package)\s*(?:is|of|:|-|–)?\s*"
    r"([^\n\r;|]{1,80})",
    re.IGNORECASE,
)

_LOCATION_LINE_RE = re.compile(
    r"\b(?:tentative\s+)?(?:job\s+|work\s+|posting\s+)?location(?:s)?\s*[:\-–]\s*([^\n\r|;]+)",
    re.IGNORECASE,
)

_CGPA_RE = re.compile(
    r"(?:\b(?:cpi|cgpa|gpa)\b\s*(?:cutoff|criteria|requirement|>=|>|is|of|:|-|–)?\s*(\d+(?:\.\d+)?)\b)"
    r"|\b(\d+(?:\.\d+)?)\s*(?:/\s*10\b|\+\s*(?:cpi|cgpa)\b)",
    re.IGNORECASE,
)

_LOCATION_ALIASES: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\b(?:bengaluru|bangalore|banglore|blr)\b", re.I), "Bengaluru"),
    (re.compile(r"\b(?:hyderabad|hyd)\b", re.I), "Hyderabad"),
    (re.compile(r"\b(?:gurugram|gurgaon|gurugaon|gurogaon)\b", re.I), "Gurugram"),
    (re.compile(r"\b(?:noida)\b", re.I), "Noida"),
    (re.compile(r"\b(?:delhi\s*ncr|new\s*delhi|delhi|ncr)\b", re.I), "Delhi NCR"),
    (re.compile(r"\b(?:mumbai|bombay|navi\s*mumbai|thane)\b", re.I), "Mumbai"),
    (re.compile(r"\b(?:pune)\b", re.I), "Pune"),
    (re.compile(r"\b(?:chennai|madras)\b", re.I), "Chennai"),
    (re.compile(r"\b(?:kolkata|calcutta)\b", re.I), "Kolkata"),
    (re.compile(r"\b(?:ahmedabad|gandhinagar|gift\s*city)\b", re.I), "Ahmedabad"),
    (re.compile(r"\b(?:jaipur)\b", re.I), "Jaipur"),
    (re.compile(r"\b(?:chandigarh|mohali)\b", re.I), "Chandigarh"),
    (re.compile(r"\b(?:indore)\b", re.I), "Indore"),
    (re.compile(r"\b(?:kochi|cochin|trivandrum|thiruvananthapuram)\b", re.I), "Kerala"),
    (re.compile(r"\b(?:remote|work\s+from\s+home|wfh)\b", re.I), "Remote"),
    (re.compile(r"\b(?:pan\s*india|across\s*india|multiple\s*locations?)\b", re.I), "Pan India"),
    (re.compile(r"\b(?:japan|tokyo|osaka)\b", re.I), "Japan"),
    (re.compile(r"\b(?:singapore)\b", re.I), "Singapore"),
    (re.compile(r"\b(?:usa|united\s*states|san\s*francisco|new\s*york|seattle|austin)\b", re.I), "USA"),
    (re.compile(r"\b(?:uk|london|europe|germany|netherlands|amsterdam)\b", re.I), "Europe/UK"),
    (re.compile(r"\b(?:dubai|uae|abu\s*dhabi)\b", re.I), "UAE"),
]

_ROLE_TAG_RULES: list[tuple[str, re.Pattern[str]]] = [
    ("SDE", re.compile(r"\b(?:sde|swe|software\s+(?:engineer|developer)|member\s+of\s+technical\s+staff)\b", re.I)),
    ("Backend", re.compile(r"\b(?:backend|back[- ]?end)\s+(?:engineer|developer)\b|\b(?:backend|distributed\s+systems|golang|microservices)\b", re.I)),
    ("Frontend", re.compile(r"\b(?:frontend|front[- ]?end)\s+(?:engineer|developer)\b|\b(?:frontend|front[- ]?end|react\.?js|ui\s+engineer)\b", re.I)),
    ("Full-Stack", re.compile(r"\b(?:full[- ]?stack|fullstack)\b", re.I)),
    ("ML/AI", re.compile(r"\b(?:machine\s+learning|deep\s+learning|ml\s+engineer|ai\s+engineer|genai|llm|nlp|computer\s+vision|applied\s+scientist|research\s+scientist)\b", re.I)),
    ("Data", re.compile(r"\b(?:data\s+(?:scien(?:tist|ce)|engineer|analyst)|business\s+analyst|analytics)\b", re.I)),
    ("Quant", re.compile(r"\b(?:quant(?:itative)?|algo(?:rithmic)?\s+trading|hft|derivatives|trader)\b", re.I)),
    ("Finance", re.compile(r"\b(?:investment\s+banking|equity\s+research|risk\s+analyst|financial\s+analyst|fintech)\b", re.I)),
    ("Product", re.compile(r"\b(?:product\s+manager|associate\s+product|apm|product\s+analyst)\b", re.I)),
    ("Consulting", re.compile(r"\b(?:consult(?:ant|ing)|strategy\s*&\s*ops|management\s+trainee)\b", re.I)),
    ("Hardware/VLSI", re.compile(r"\b(?:vlsi|asic|rtl|fpga|verification\s+engineer|physical\s+design|hardware\s+engineer|embedded\s+(?:systems|engineer)|semiconductor)\b", re.I)),
    ("DevOps/Cloud", re.compile(r"\b(?:devops|sre|site\s+reliability|cloud\s+engineer|infrastructure\s+engineer|kubernetes)\b", re.I)),
    ("Security", re.compile(r"\b(?:cyber\s*security|cybersecurity|security\s+engineer|appsec|infosec)\b", re.I)),
    ("Core", re.compile(r"\b(?:mechanical|civil|chemical|aerospace|electrical\s+engineer|manufacturing|supply\s+chain|operations\s+manager)\b", re.I)),
]


def _strip_invisible(text: str) -> str:
    if not text:
        return ""
    cleaned = _INVISIBLE_CHARS_RE.sub("", text).replace("\xa0", " ")
    return " ".join(cleaned.split())


def _clean_text_val(val: Any) -> str:
    if val is None:
        return ""
    text = re.sub(r"<[^>]+>", " ", str(val))
    text = _strip_invisible(html.unescape(text))
    if text.lower().strip(" .:-–") in _EMPTY_PLACEHOLDERS:
        return ""
    return text


def _parse_raw_json(raw_val: Any) -> dict[str, Any]:
    if isinstance(raw_val, dict):
        return raw_val
    if isinstance(raw_val, str) and raw_val.strip():
        try:
            parsed = json.loads(raw_val)
            return parsed if isinstance(parsed, dict) else {}
        except json.JSONDecodeError:
            return {}
    return {}


def _to_lpa(num: float, unit: str) -> float | None:
    u = (unit or "").lower().strip()
    if u.startswith("cr"):
        return round(num * 100.0, 2)
    if u == "k":
        return round(num / 100.0, 2)
    if u.startswith(("lpa", "lakh", "lac")) or u == "l":
        return round(num, 2)
    if num >= 100_000:
        return round(num / 100_000.0, 2)
    if 1.5 <= num <= 500.0:
        return round(num, 2)
    return None


def _detect_currency(text: str) -> str:
    # Strip per-diem / travel allowance clauses before currency inference
    stripped = _PERK_ALLOWANCE_CLAUSE_RE.sub(" ", text)
    has_usd = bool(_CURRENCY_USD_RE.search(stripped))
    has_jpy = bool(_CURRENCY_JPY_RE.search(stripped))
    has_sgd = bool(_CURRENCY_SGD_RE.search(stripped))
    has_eur = bool(_CURRENCY_EUR_RE.search(stripped))
    has_gbp = bool(_CURRENCY_GBP_RE.search(stripped))
    has_other = bool(_CURRENCY_OTHER_RE.search(stripped))
    has_inr = bool(_CURRENCY_INR_RE.search(stripped))

    def _foreign_code() -> str | None:
        if has_sgd:
            return "SGD"
        if has_jpy:
            return "JPY"
        if has_usd:
            return "USD"
        if has_eur:
            return "EUR"
        if has_gbp:
            return "GBP"
        if has_other:
            return "OTHER"
        return None

    fcode = _foreign_code()
    if fcode and not has_inr:
        return fcode
    if has_inr:
        return "INR"
    return fcode or "INR"


def _extract_inr_lpa_candidates(text: str, *, allow_bare_range: bool = False) -> list[tuple[float, float]]:
    """Extracts (min_lpa, max_lpa) candidates from an INR text snippet."""
    if not text:
        return []
    candidates: list[tuple[float, float]] = []

    for m in _RANGE_RE.finditer(text):
        try:
            n1 = float(m.group(1).replace(",", ""))
            n2 = float(m.group(2).replace(",", ""))
        except ValueError:
            continue
        unit = m.group(3) or ""
        if not unit and n1 < 1000 and n2 < 1000:
            if not allow_bare_range and not re.search(r"\b(?:lpa|lakhs?|lacs?)\b", text, re.I):
                continue
        v1 = _to_lpa(n1, unit)
        v2 = _to_lpa(n2, unit)
        if v1 is not None and v2 is not None and 1.5 <= min(v1, v2) <= 500.0 and max(v1, v2) <= 500.0:
            candidates.append((min(v1, v2), max(v1, v2)))

    if candidates:
        return candidates

    for m in _SINGLE_UNIT_RE.finditer(text):
        try:
            n = float(m.group(1).replace(",", ""))
        except ValueError:
            continue
        v = _to_lpa(n, m.group(2))
        if v is not None and 1.5 <= v <= 500.0:
            candidates.append((v, v))

    if candidates:
        return candidates

    for m in _RAW_RUPEE_RE.finditer(text):
        try:
            n = float(m.group(1).replace(",", ""))
        except ValueError:
            continue
        if 150_000 <= n <= 50_000_000:
            v = round(n / 100_000.0, 2)
            candidates.append((v, v))

    return candidates


def _extract_explicit_ctc_candidates(text: str) -> list[tuple[float, float]]:
    """Extracts CTC candidates only from explicit CTC/Total/Target-comp phrases or true ranges."""
    if not text:
        return []
    # Prefer explicit Total/CTC/Target compensation labeled segments
    explicit_hits: list[tuple[float, float]] = []
    for m in _EXPLICIT_CTC_PHRASE_RE.finditer(text):
        seg = m.group(1)
        # Stop before sub-component labels if they appear on the same line
        seg_clean = _NON_CTC_COMPONENT_RE.sub(" ", seg)
        cands = _extract_inr_lpa_candidates(seg_clean)
        if cands:
            explicit_hits.append(cands[0])

    if explicit_hits:
        return explicit_hits

    # Otherwise strip sub-component amounts (Variable/Joining/Bonus/ESOP/Base) and check remaining
    cleaned = _NON_CTC_COMPONENT_RE.sub(" ", text)
    return _extract_inr_lpa_candidates(cleaned)


def _format_raw_short(
    ctc_min: float | None,
    ctc_max: float | None,
    currency: str,
    period: str,
    raw_snippet: str,
) -> str:
    if currency == "INR" and period == "annual" and ctc_max is not None:
        if ctc_min is not None and abs(ctc_min - ctc_max) > 0.01:
            return f"₹{ctc_min:g}–{ctc_max:g} LPA"
        return f"₹{ctc_max:g} LPA"

    if _ATTACHED_IMAGE_RE.search(raw_snippet):
        return "See attached image"

    if currency == "INR" and period == "annual" and ctc_max is None:
        return "Undisclosed"

    if not raw_snippet or _UNDISCLOSED_RE.search(raw_snippet):
        return "Undisclosed"

    if currency != "INR":
        total_m = _FOREIGN_TOTAL_CTC_RE.search(raw_snippet)
        if total_m:
            return " ".join(total_m.group(1).split())
        matches = _FOREIGN_CTC_PHRASE_RE.findall(raw_snippet)
        if matches:
            return " ".join(matches[0].split())

    cleaned = " ".join(raw_snippet.split())
    if len(cleaned) > 75:
        return cleaned[:72].rstrip(" ,;-") + "..."
    return cleaned


def _parse_location_tag(raw_data: dict[str, Any], *texts: str) -> str:
    candidates: list[str] = []
    for key in ("tentative_job_location", "job_location", "location"):
        val = _clean_text_val(raw_data.get(key))
        if val:
            candidates.append(val)
    for txt in texts:
        if not txt:
            continue
        m = _LOCATION_LINE_RE.search(txt)
        if m:
            val = _clean_text_val(m.group(1))
            if val:
                candidates.append(val[:120])

    for cand in candidates:
        matched: list[str] = []
        for pat, label in _LOCATION_ALIASES:
            if pat.search(cand) and label not in matched:
                matched.append(label)
        if matched:
            return ", ".join(matched[:3])
        short = cand.split("|")[0].split(";")[0].strip(" ,.-")
        if short and len(short) <= 40:
            return short
        if short:
            return short[:37].rstrip() + "..."
    return ""


def _parse_min_cgpa(raw_data: dict[str, Any], eligibility: str, clean_text: str) -> float | None:
    for key in ("cpi_cutoff", "cpi_criteria", "additional_eligibility"):
        raw = _clean_text_val(raw_data.get(key))
        if raw:
            m = _CGPA_RE.search(raw) if key == "additional_eligibility" else re.search(r"\b(\d+(?:\.\d+)?)\b", raw)
            if m:
                num_str = m.group(1) if m.lastindex == 1 else (m.group(1) or m.group(2))
                if num_str:
                    val = float(num_str)
                    if 4.0 <= val <= 10.0:
                        return round(val, 2)
    for txt in (eligibility, clean_text):
        if not txt:
            continue
        m = _CGPA_RE.search(txt)
        if m:
            num_str = m.group(1) or m.group(2)
            if num_str:
                val = float(num_str)
                if 4.0 <= val <= 10.0:
                    return round(val, 2)
    return None


def _extract_role_tags(role: str, profile: str, profile_category: str, sub_profile: str) -> list[str]:
    combined = " | ".join(x for x in (role, profile, profile_category, sub_profile) if x)
    tags: list[str] = []
    for tag, pat in _ROLE_TAG_RULES:
        if pat.search(combined) and tag not in tags:
            tags.append(tag)
    if not tags and profile_category and profile_category != "Other":
        tags.append(profile_category)
    return tags[:6]


def parse_jd_tags(
    package_info: str = "",
    raw_json: Any = None,
    clean_text: str = "",
    drive_jd_text: str = "",
    role: str = "",
    profile: str = "",
    eligibility: str = "",
    location: str = "",
    profile_category: str = "",
    sub_profile: str = "",
) -> dict[str, Any]:
    """Parses normalized CTC/Base, currency, period, review flag, location, CGPA, and role tags."""
    raw_data = _parse_raw_json(raw_json)
    if location and not raw_data.get("location"):
        raw_data = {**raw_data, "location": location}

    clean_text_norm = _strip_invisible(clean_text)
    drive_jd_norm = _strip_invisible(drive_jd_text)
    eligibility_norm = _strip_invisible(eligibility)

    ctc_inr_raw = _clean_text_val(raw_data.get("ctc_inr"))
    ctc_fr_raw = _clean_text_val(raw_data.get("ctc_fr"))
    first_ctc_raw = _clean_text_val(raw_data.get("first_ctc"))
    cost_to_company = _clean_text_val(raw_data.get("cost_to_company"))
    pkg_details = _clean_text_val(raw_data.get("package_details"))
    pkg_info = _clean_text_val(package_info)

    # Strict base_lpa: explicit Base / Fixed only (never Gross or Take-Home)
    base_raw_explicit = _clean_text_val(raw_data.get("base"))

    comp_parts = [
        x
        for x in (
            ctc_inr_raw,
            first_ctc_raw,
            cost_to_company,
            pkg_details,
            pkg_info,
            ctc_fr_raw,
        )
        if x and not re.fullmatch(r"0+(?:\.0+)?", x)
    ]
    comp_text = " | ".join(comp_parts)

    if not comp_text:
        for txt in (clean_text_norm, drive_jd_norm):
            if not txt:
                continue
            m = _CTC_LABEL_RE.search(txt)
            if m:
                comp_text = _clean_text_val(m.group(1))
                break

    currency = _detect_currency(comp_text) if comp_text else "INR"
    if ctc_fr_raw and not ctc_inr_raw and currency == "INR":
        currency = _detect_currency(ctc_fr_raw)
        if currency == "INR" and not _CURRENCY_INR_RE.search(ctc_fr_raw):
            currency = "OTHER"

    comp_no_perks = _PERK_ALLOWANCE_CLAUSE_RE.sub(" ", comp_text)
    has_monthly = bool(_MONTHLY_RE.search(comp_no_perks))
    has_annual = bool(_ANNUAL_RE.search(comp_no_perks))
    if has_monthly and not has_annual and not ctc_inr_raw:
        period = "monthly"
    elif has_monthly and not any(
        _SINGLE_UNIT_RE.search(x) or _RANGE_RE.search(x)
        for x in (ctc_inr_raw, cost_to_company, pkg_details, pkg_info)
    ):
        period = "monthly"
    else:
        period = "annual"

    ctc_min_lpa: float | None = None
    ctc_max_lpa: float | None = None
    base_lpa: float | None = None
    needs_review = False

    if not comp_text or _UNDISCLOSED_RE.search(comp_text) or _ATTACHED_IMAGE_RE.search(comp_text):
        if _ATTACHED_IMAGE_RE.search(comp_text) or _UNDISCLOSED_RE.search(comp_text):
            needs_review = True
    elif currency != "INR" or period != "annual":
        ctc_min_lpa = None
        ctc_max_lpa = None
        base_lpa = None
        if _CURRENCY_INR_RE.search(comp_no_perks) and currency != "INR":
            needs_review = True
        elif has_monthly and has_annual:
            needs_review = True
    else:
        # 1. Explicit Total / CTC / Target-comp from descriptive fields
        explicit_text_cands: list[tuple[float, float]] = []
        for fld in (cost_to_company, pkg_details, pkg_info):
            if fld:
                cands = _extract_explicit_ctc_candidates(fld)
                if cands:
                    explicit_text_cands.extend(cands)
                    break

        # 2. Structured ctc_inr / first_ctc
        structured_cands: list[tuple[float, float]] = []
        for fld in (ctc_inr_raw, first_ctc_raw):
            if fld and not re.fullmatch(r"0+(?:\.0+)?", fld):
                cands = _extract_inr_lpa_candidates(fld)
                if not cands and re.fullmatch(r"\d+(?:\.\d+)?", fld):
                    v = _to_lpa(float(fld), "")
                    if v is not None:
                        cands = [(v, v)]
                if cands:
                    structured_cands.extend(cands)
                    break

        # Prefer explicit Total/CTC when structured ctc_inr only captured Base or is lower than explicit Total
        candidates = explicit_text_cands or structured_cands
        if explicit_text_cands and structured_cands:
            exp_max = max(c[1] for c in explicit_text_cands)
            str_max = max(c[1] for c in structured_cands)
            if abs(exp_max - str_max) > 0.5:
                candidates = explicit_text_cands if exp_max > str_max else structured_cands
                needs_review = True

        if candidates:
            has_true_range = any(abs(c[1] - c[0]) > 0.01 for c in candidates)
            is_multi_tier = bool(_MULTI_TIER_RE.search(comp_no_perks))
            if has_true_range or (is_multi_tier and len(candidates) > 1):
                ctc_min_lpa = min(c[0] for c in candidates)
                ctc_max_lpa = max(c[1] for c in candidates)
            else:
                # Single role without explicit range: keep primary/highest explicit CTC, not min of components
                best = max(c[1] for c in candidates)
                ctc_min_lpa = best
                ctc_max_lpa = best
                if len({round(c[1], 2) for c in candidates}) > 1:
                    needs_review = True
        else:
            if re.search(r"\d", comp_no_perks):
                needs_review = True

        # Strict base_lpa: explicit Base / Fixed only
        if base_raw_explicit and not re.fullmatch(r"0+(?:\.0+)?", base_raw_explicit):
            if _detect_currency(base_raw_explicit) == "INR" and not _MONTHLY_RE.search(base_raw_explicit):
                bc = _extract_inr_lpa_candidates(base_raw_explicit)
                if not bc and re.fullmatch(r"\d+(?:\.\d+)?", base_raw_explicit):
                    v = _to_lpa(float(base_raw_explicit), "")
                    if v is not None:
                        bc = [(v, v)]
                if bc:
                    base_lpa = max(c[1] for c in bc)

        if base_lpa is None:
            for txt in (cost_to_company, pkg_details, pkg_info, clean_text_norm):
                if not txt:
                    continue
                bm = _BASE_EXPLICIT_RE.search(txt)
                if bm:
                    seg = bm.group(1)
                    if _detect_currency(seg) == "INR" and not _MONTHLY_RE.search(seg):
                        bc = _extract_inr_lpa_candidates(seg)
                        if bc:
                            base_lpa = max(c[1] for c in bc)
                            break

        if base_lpa is not None and ctc_max_lpa is not None and base_lpa > ctc_max_lpa * 1.05:
            needs_review = True

    # Flag genuine ambiguity (multi-tier degrees or non-NA ESOP/RSU/equity)
    comp_without_empty_bonuses = _EMPTY_BONUS_LABEL_RE.sub(" ", comp_no_perks)
    if comp_without_empty_bonuses and (
        _MULTI_TIER_RE.search(comp_without_empty_bonuses)
        or _AMBIGUOUS_COMP_RE.search(comp_without_empty_bonuses)
    ):
        needs_review = True

    raw_snippet = pkg_info or cost_to_company or pkg_details or ctc_fr_raw or ctc_inr_raw or comp_text
    ctc_raw_short = _format_raw_short(ctc_min_lpa, ctc_max_lpa, currency, period, raw_snippet)

    location_tag = _parse_location_tag(raw_data, clean_text_norm, pkg_info, drive_jd_norm)
    min_cgpa = _parse_min_cgpa(raw_data, eligibility_norm, clean_text_norm)
    role_tags = _extract_role_tags(role, profile, profile_category, sub_profile)

    return {
        "ctc_min_lpa": ctc_min_lpa,
        "ctc_max_lpa": ctc_max_lpa,
        "base_lpa": base_lpa,
        "ctc_currency": currency,
        "ctc_period": period,
        "ctc_raw_short": ctc_raw_short,
        "ctc_needs_review": needs_review,
        "location_tag": location_tag,
        "min_cgpa": min_cgpa,
        "role_tags": role_tags,
    }


def parse_proforma_tags(row: dict[str, Any]) -> dict[str, Any]:
    """Convenience wrapper accepting a proforma DB row dict."""
    return parse_jd_tags(
        package_info=row.get("package_info") or "",
        raw_json=row.get("raw_json"),
        clean_text=row.get("clean_text") or "",
        drive_jd_text=row.get("drive_jd_text") or "",
        role=row.get("role") or "",
        profile=row.get("profile") or "",
        eligibility=row.get("eligibility") or "",
        profile_category=row.get("profile_category") or "",
        sub_profile=row.get("sub_profile") or "",
    )
