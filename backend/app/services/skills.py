import re
from collections import Counter
from itertools import combinations

RAW_SKILL_CATALOG: dict[str, dict[str, str]] = {
    "Languages": {
        "Python": r"\bpython\b",
        "C++": r"(?<![A-Za-z0-9_])c\+\+(?![A-Za-z0-9_])|\bcpp\b",
        "C": r"(?<![A-Za-z0-9_\-.+])(?-i:C)(?![A-Za-z0-9_\-.+#+])|\bembedded\s+c\b|\bc\s+(?:programming|language)\b",
        "Java": r"\bjava\b(?!\s*script)",
        "JavaScript": r"\bjavascript\b|\becmascript\b|(?<!\.)\bjs\b",
        "TypeScript": r"\btypescript\b|\btsx\b",
        "Go": (
            r"\bgolang\b|\bgo\s+(?:programming|language|developer|engineer|backend|microservices)\b"
            r"|(?:python|java|c\+\+|rust|typescript|javascript|kotlin|ruby)[,\s/]+(?-i:Go)\b"
            r"|(?-i:\bGo\b)[,\s/]+(?:python|java|c\+\+|rust|typescript|javascript|kotlin|ruby)\b"
        ),
        "Rust": r"\brust\b(?!\s*(?:proof|free|prevent|protect|coat|remov|resist))",
        "SQL": r"\bsql\b|\bt-sql\b|\bpl/sql\b",
        "R": r"(?<![A-Za-z0-9_\-.+&])(?-i:R)(?![A-Za-z0-9_\-.+&])(?!\s*&\s*[Dd])|\brstudio\b|\br\s+(?:programming|language)\b",
        "MATLAB": r"\bmatlab\b|\bsimulink\b",
        "Bash / Shell": r"\bbash\b|\bshell\s+script(?:ing)?\b|\bzsh\b|\bpowershell\b",
    },
    "Software & CS Core": {
        "DSA": r"\bdsa\b|data structures(?:\s+and|\s*&|\s*,)?\s+algorithms|\balgorithms\s+and\s+data\s+structures\b",
        "OOP": r"\boop[s]?\b|object[- ]oriented",
        "System Design": r"system design|high[- ]level design|low[- ]level design|\bhld\b|\blld\b|distributed systems?",
        "OS": r"operating systems?|\brtos\b|\bposix\b|\bkernel\b|\bos\s+(?:concepts|fundamentals|internals)\b",
        "Computer Networks": r"computer networks?|networking\s+protocols|\btcp/ip\b|\bhttp/?2?\b|\bdns\b|\bsockets?\b",
        "DBMS": r"\bdbms\b|\brdbms\b|database management",
        "Multithreading / Concurrency": r"multi[- ]?thread(?:ing|ed)?|concurren(?:cy|t)|parallel(?:ism|\s+computing)|\basync(?:io)?\b",
        "Microservices": r"\bmicroservices?\b|event[- ]driven architecture",
        "GraphQL": r"\bgraphql\b",
        "WebSockets": r"\bwebsockets?\b|\bsocket\.io\b",
        "Testing / Unit Tests": (
            r"unit test(?:ing|s)?|\bpytest\b|\bjunit\b|\bjest\b|\bselenium\b"
            r"|\bplaywright\b|\bcypress\b|test automation|\btdd\b"
        ),
    },
    "Web & Backend": {
        "FastAPI": r"\bfastapi\b",
        "Django": r"\bdjango\b",
        "Flask": r"\bflask\b",
        "Node.js": r"\bnode\.?js\b",
        "Express": (
            r"\bexpress\.js\b|\bexpressjs\b"
            r"|(?:node\.?js|react|mongodb|mern)[,/\s&]+express\b"
            r"|\bexpress[,/\s&]+(?:node\.?js|react|mongodb)\b"
        ),
        "Spring Boot": r"spring\s*boot|\bspring\s+framework\b|\bhibernate\b",
        "React": r"\breact(?:\.js|js|\s+native)?\b",
        "Next.js": r"\bnext\.?js\b",
        "Angular": r"\bangular(?:\.js|js)?\b",
        "HTML / CSS": r"\bhtml5?\b|\bcss3?\b",
        "Tailwind": r"\btailwind(?:\s*css)?\b",
        "REST APIs": r"\brest(?:ful)?\s*api[s]?\b|\bweb\s*api[s]?\b|\bapi\s+(?:design|development|integration)\b",
    },
    "Cloud, DevOps & DBs": {
        "Docker": r"\bdocker\b|\bcontainer(?:ization|s)\b",
        "Kubernetes": r"\bkubernetes\b|\bk8s\b|\bhelm\b",
        "AWS": r"\baws\b|amazon web services|\bs3\b|\bec2\b|\blambda\b|\bbedrock\b|\bsagemaker\b",
        "GCP": r"\bgcp\b|google cloud|\bbigquery\b|\bvertex ai\b",
        "Azure": r"\bazure\b",
        "Linux": r"\blinux\b|\bubuntu\b|\bunix\b",
        "Git": r"\bgit\b|\bgithub\b|\bgitlab\b|\bbitbucket\b",
        "CI/CD": r"\bci/cd\b|\bci-cd\b|continuous integration|\bjenkins\b|\bgithub actions\b|\bterraform\b|\bansible\b",
        "PostgreSQL": r"\bpostgres(?:ql)?\b",
        "MySQL": r"\bmysql\b",
        "MongoDB": r"\bmongodb\b|\bmongoose\b",
        "Redis": r"\bredis\b",
        "Kafka": r"\bkafka\b|\brabbitmq\b",
        "Elasticsearch": r"\belasticsearch\b|\bopensearch\b|\belk\b",
        "Vector DBs": (
            r"vector\s*(?:db|database|store)[s]?|\bfaiss\b|\bpinecone\b"
            r"|\bchroma(?:db)?\b|\bqdrant\b|\bweaviate\b|\bmilvus\b|\bpgvector\b"
        ),
    },
    "Data & Analytics": {
        "Pandas / NumPy": r"\bpandas\b|\bnumpy\b|\bscipy\b",
        "Excel": (
            r"(?-i:\bExcel\b)|\b(?:ms|microsoft|advanced)\s+excel\b"
            r"|\bexcel\s+(?:vba|macros|formulas|dashboards|modeling|sheets)\b|\bpivot\s+tables?\b|\bvlookup\b"
        ),
        "Power BI": r"\bpower\s*bi\b|\bdax\b",
        "Tableau": r"\btableau\b",
        "Spark": r"(?-i:\bSpark\b)|\bapache\s+spark\b|\bpyspark\b|\bdatabricks\b",
        "Airflow": r"\bairflow\b|\bdagster\b|\bprefect\b",
        "ETL / Data Pipelines": r"\betl\b|\belt\b|data pipeline[s]?|data warehous(?:e|ing)|\bsnowflake\b|\bredshift\b|\bdbt\b",
        "Statistics / Probability": r"\bstatistics\b|\bstatistical\b|\bprobability\b|\bhypothesis testing\b|\bregression\b|\bbayesian\b|\bstochastic\b",
        "A/B Testing": r"\ba/b\s+test(?:ing|s)?\b|\bexperimentation\b",
        "Econometrics / Time Series": r"\beconometrics?\b|\btime[- ]series\b|\bforecasting\b|\barima\b",
    },
    "ML & AI/GenAI": {
        "Machine Learning": r"machine learning|\bml\s+(?:models?|algorithms?|pipelines?|systems?)\b",
        "Deep Learning": r"deep learning|\bneural network[s]?\b|\bcnn\b|\brnn\b|\blstm\b|\bgan[s]?\b",
        "PyTorch": r"\bpytorch\b",
        "TensorFlow": r"\btensorflow\b|\bkeras\b",
        "Scikit-learn": r"scikit[- ]learn|\bsklearn\b",
        "NLP": r"\bnlp\b|natural language processing|\bner\b|\btokenization\b",
        "Computer Vision": r"computer vision|\bopencv\b|\byolo\b|object detection|image segmentation",
        "Transformers": r"\btransformer\s+(?:models?|architectures?)\b|\bhugging\s*face\s+transformers\b|\battention\s+mechanism\b|\bvision\s+transformer\b|\bbert\b",
        "LLMs": r"\bllm[s]?\b|large language model[s]?|\bfoundation model[s]?\b",
        "RAG": r"\brag\b|retrieval[- ]augmented",
        "Agents / Agentic": r"\bagentic\b|\bai agent[s]?\b|\bmulti[- ]?agent\b|\bllm agent[s]?\b",
        "LangChain": r"\blangchain\b",
        "LangGraph": r"\blanggraph\b",
        "LlamaIndex": r"\bllamaindex\b|llama[- ]index",
        "Prompt Engineering": r"prompt engineering|\bprompting\b|\bfew[- ]shot\b|\bchain[- ]of[- ]thought\b",
        "Embeddings": r"\bembedding[s]?\b",
        "Fine-tuning / LoRA": r"fine[- ]?tun(?:ing|ed|e)?|\blora\b|\bqlora\b|\bpeft\b|\brlhf\b",
        "Eval & Guardrails": r"\bragas\b|\bdeepeval\b|\bguardrail[s]?\b|\bhallucination[s]?\b|\bllm eval|\bevals\b",
        "OpenAI API": r"\bopenai\b|\bgpt[- ]?[345o]",
        "Gemini API": r"\bgemini\b|\bvertex ai\b",
        "Hugging Face": r"hugging ?face|\bdiffusers\b",
        "MLOps": r"\bmlops\b|\bmlflow\b|\bweights & biases\b|\bwandb\b|\bkubeflow\b|\bvllm\b",
    },
    "Core Engineering & Quant": {
        "Embedded / Firmware": r"\bembedded\b|\bfirmware\b|\bmicrocontroller[s]?\b|\barm\s+cortex\b|\bstm32\b|\bbsp\b|\bi2c\b|\bspi\b|\buart\b|\bcan\s+bus\b",
        "VLSI / RTL / FPGA": r"\bvlsi\b|\brtl\b|\bverilog\b|\bsystemverilog\b|\bvhdl\b|\bfpga\b|\basic\b|\bphysical design\b|\bstatic timing\b",
        "CAD / FEA / CFD": r"\bcad\b|\bcae\b|\bfea\b|\bcfd\b|\bansys\b|\bsolidworks\b|\bautocad\b|\bcatia\b|\bfinite element\b",
        "Control Systems / Robotics": r"\bcontrol systems?\b|\bpid\b|\bros2?\b|\brobotics\b|\bkinematics\b|\bslam\b",
        "Signal Processing / RF": r"signal processing|\bdsp\b|\brf\b|\bantenna\b|\bmodulation\b",
        "Quant / Derivatives / Risk": (
            r"\bquantitative\b|\bderivatives\b|\boptions pricing\b|\bblack[- ]scholes\b"
            r"|\bfixed income\b|\bbacktesting\b|\balgorithmic trading\b|\bmarket making\b|\bvalue at risk\b"
        ),
    },
}

COMPILED_CATALOG: dict[str, dict[str, re.Pattern]] = {
    cat: {skill: re.compile(pat, re.IGNORECASE) for skill, pat in skills.items()}
    for cat, skills in RAW_SKILL_CATALOG.items()
}

SKILL_PATTERNS: dict[str, re.Pattern] = {
    skill: pattern
    for skills in COMPILED_CATALOG.values()
    for skill, pattern in skills.items()
}

CANONICAL_SKILL_MAP: dict[str, str] = {
    skill.lower(): skill for skill in SKILL_PATTERNS
}

_SENTENCE_SPLIT_RE = re.compile(r"(?:\r?\n)+|(?<=[.!?])\s+")

_GENAI_SIGNAL_RE = re.compile(
    r"\b(?:gen(?:erative)?\s*ai|llm[s]?|rag|retrieval[- ]augmented|agentic|langchain|langgraph|llamaindex|prompt engineering|gpt[- ]?[345o]|openai)\b",
    re.IGNORECASE,
)


def extract_skills(text: str) -> list[str]:
    """Returns sorted list of unique matched skills for a single JD or resume text."""
    if not text:
        return []
    found = [
        name
        for name, pattern in SKILL_PATTERNS.items()
        if pattern.search(text)
    ]
    return sorted(set(found))


def find_skill_snippet(text: str, skill_name: str, max_len: int = 220) -> str:
    """Returns one short sentence (<= max_len chars) from text mentioning skill_name."""
    if not text:
        return ""
    pattern = SKILL_PATTERNS.get(skill_name)
    if not pattern:
        return ""

    for raw_chunk in _SENTENCE_SPLIT_RE.split(text):
        cleaned = " ".join(raw_chunk.lstrip("•-*· \t").split())
        if not cleaned:
            continue
        match = pattern.search(cleaned)
        if not match:
            continue
        if len(cleaned) <= max_len:
            return cleaned

        # Center a window around the matched term without exceeding max_len
        half = (max_len - 6) // 2
        start = max(0, match.start() - half)
        end = min(len(cleaned), start + max_len - 6)
        if start > 0:
            space = cleaned.find(" ", start, match.start())
            if space != -1:
                start = space + 1
        if end < len(cleaned):
            space = cleaned.rfind(" ", match.end(), end)
            if space != -1:
                end = space
        prefix = "..." if start > 0 else ""
        suffix = "..." if end < len(cleaned) else ""
        snippet = f"{prefix}{cleaned[start:end].strip()}{suffix}"
        return snippet[:max_len]
    return ""


def _norm(text: str) -> str:
    return " ".join((text or "").lower().split())


def _has_any(text: str, keywords: tuple[str, ...]) -> bool:
    return any(re.search(kw, text) for kw in keywords)


def classify_profile(
    profile_text: str, role_text: str, full_text: str
) -> tuple[str, str]:
    """Maps a proforma into (profile_category, sub_profile) using title, role tags, and JD text."""
    p = _norm(profile_text)
    r = _norm(role_text)
    f = _norm(full_text[:4000])

    # 1. Explicit Silicon / VLSI / Hardware / Aerospace / Mechanical / Civil / Chemical Core roles
    if _has_any(
        p,
        (
            r"\b(?:asic|vlsi|fpga|rfic|rtl|silicon|post-silicon|physical design|formal verification|pcb)\b",
            r"\b(?:analog|digital)\s+(?:ic\s+)?(?:mixed\s+signal\s+)?engineer\b",
            r"\bhardware\b",
            r"\byield development\b",
            r"\bquantum\s+(?:photonics|optomechanical|instrumentation|rf)\b",
        ),
    ):
        return ("Core Engineering", "Hardware / VLSI / Silicon")

    if _has_any(
        p,
        (
            r"\b(?:mechanical|aerodynamics|avionics|propulsion|aero-structures|aerothermal|astrodynamic)\b",
            r"\b(?:turbomachinery|aircraft|flight dynamics|flight physics|flight control|cabin|liquid propulsion)\b",
            r"\b(?:cae|cfd|fea|material science|blade manufacturing|structural dynamics|gnc)\b",
            r"\b(?:engineer\s*[–-]\s*(?:design|structures)|design engineer)\b",
        ),
    ):
        return ("Core Engineering", "Mechanical / Aero / Design")

    if _has_any(p, (r"\b(?:civil|hydraulics|structural(?:\s+design)?\s+engineer|transportation)\b",)):
        return ("Core Engineering", "Civil / Infrastructure")

    if _has_any(p, (r"\b(?:chemical|bioprocess|process\s+engineering|cell\s*&\s*chemical)\b",)):
        return ("Core Engineering", "Chemical / Process / Bio")

    if _has_any(
        p,
        (
            r"\b(?:electrical|power\s+systems|power\s+electronics|bess|solar|wind|signal processing)\b",
            r"\b(?:instrumentation\s*&\s*control|controls\s+engineer|communications\s+engineer)\b",
        ),
    ):
        return ("Core Engineering", "Electrical / Power / Controls")

    # 2. Quant & Finance
    if _has_any(
        p,
        (
            r"\bquant(?:itative)?\s*(?:research|strategist|options|analyst)?\b",
            r"\b(?:ib\s+quant|desk\s+quant)\b",
        ),
    ):
        if _has_any(p, (r"\bresearch|strategist\b",)):
            return ("Quant & Finance", "Quant Researcher")
        return ("Quant & Finance", "Quant / Desk Analyst")

    if _has_any(p, (r"\btrading\s+systems\b",)):
        return ("Quant & Finance", "Trading Systems")

    if _has_any(
        p,
        (
            r"\b(?:actuarial|investment\s+analyst|credit\s+strategy|model\s+risk|enterprise\s+risk)\b",
            r"\b(?:finance|internal\s+audit|international\s+markets)\b",
        ),
    ):
        return ("Quant & Finance", "Finance / Risk / Actuarial")

    # 3. Embedded Software vs Core Embedded
    if _has_any(p, (r"\bembedded\b", r"\bfirmware\b")):
        if "software" in p or ("it / software" in r and "hardware" not in p):
            return ("Software", "Systems / Embedded")
        return ("Core Engineering", "Embedded / Firmware / IoT")

    # 4. Graduate Engineer Trainees (GET / PGET) & Core Trainees
    if _has_any(
        p,
        (
            r"\b(?:graduate\s+engineer\s+trainee|post[- ]?graduate\s+engineer\s+trainee|graduate\s+trainee\s+engineer)\b",
            r"\b(?:get|pget|eedp)\b",
            r"\b(?:graduate\s+engineer|engineering\s+trainee|engineer\s+trainee|trainee\s+engineer|field\s+engineer\s+trainee)\b",
            r"\b(?:probationary\s+engineer|process\s+planning\s+engineer|technical\s+executive|executive\s+technical)\b",
            r"\b(?:assistant,\s*technical|lead\s+program|technical\s+leaders\s+program)\b",
        ),
    ) and not _has_any(p, (r"\bdata\s+engineer", r"\bsoftware\b")):
        return ("Core Engineering", "Graduate Engineer Trainee")

    # 5. AI vs ML
    is_ml_specific = _has_any(
        p,
        (
            r"\bmachine\s+learning\b",
            r"\bapplied\s+scientist\b",
            r"\bsystem\s+engineer\s*[-–]\s*ml\b",
            r"\b(?:vla|world\s+models|robotics\s+systems)\s+research\s+scientist\b",
            r"\bscientist\s*[-–]?\s*model+er\b",
        ),
    )
    is_ai_specific = _has_any(
        p,
        (
            r"\b(?:ai|artificial\s+intelligence|aiml|ai/ml|gen(?:erative)?\s*ai|agentic)\b",
        ),
    )

    if is_ml_specific and not _has_any(p, (r"\bgen(?:erative)?\s*ai\b", r"\bagentic\b", r"\bai\s+engineer\b")):
        if _has_any(p, (r"\b(?:research|scientist|model+er)\b",)):
            return ("ML", "ML Research")
        return ("ML", "ML Engineer")

    if is_ai_specific:
        if _has_any(p, (r"\b(?:gen(?:erative)?\s*ai|llm|rag|agentic)\b",)) or _GENAI_SIGNAL_RE.search(f):
            return ("AI", "GenAI / LLM / RAG")
        if _has_any(p, (r"\b(?:vision|nlp|speech|multimodal)\b",)):
            return ("AI", "NLP / CV")
        if _has_any(p, (r"\b(?:research|scientist)\b",)):
            return ("AI", "AI Research")
        return ("AI", "AI Engineer")

    # 6. Product & Consulting (check before Software/Data for APM/Consulting roles with Backend/Tech suffixes)
    if _has_any(
        p,
        (
            r"\b(?:product\s+manager|program\s+manager|product\s+definition)\b",
        ),
    ):
        return ("Product & Consulting", "Product Manager")

    if _has_any(p, (r"\b(?:product\s+designer|user\s+experience\s+designer|ux\s+designer|design\s+associate|associate\s+designer)\b",)):
        return ("Product & Consulting", "Design / UX")

    if _has_any(p, (r"\b(?:founder'?s\s+(?:office|core)|entrepreneur\s+in\s+residence)\b",)):
        return ("Product & Consulting", "Founder's Office / General Management")

    if _has_any(
        p,
        (
            r"\b(?:associate\s+consultant|management\s+consult(?:ant|ing)|digital\s+consultant|solutions\s+consultant|growth\s*&\s*strategist)\b",
            r"\b(?:consultant|innovation\s+specialist|innovation\s+and\s+strategy|strategy\s*&\s*ops|customer\s+success)\b",
            r"\b(?:management\s+trainee|global\s+emerging\s+leader|leadership\s+program|category\s+manager)\b",
        ),
    ) and "data science" not in p:
        return ("Product & Consulting", "Management / Strategy Consulting")

    # 7. Data (Scientist, Engineer, Analyst, Business Analyst)
    if _has_any(p, (r"\b(?:data\s+scien(?:tist|ce)|ds\s+trainee)\b",)):
        return ("Data", "Data Scientist")

    if _has_any(p, (r"\b(?:data\s+engineer(?:ing)?|data\s+eng)\b",)):
        return ("Data", "Data Engineer")

    if _has_any(p, (r"\bbusiness\s+analy(?:st|tics)\b", r"\bstrategy\s+analyst\b", r"\bbusiness\s+consulting\s*[-–]\s*analyst\b")):
        return ("Data", "Business Analyst")

    if _has_any(
        p,
        (
            r"\b(?:data\s+analyst|data\s+analytics|data\s+trainee|product\s+analyst|growth\s+analyst|trainee\s+analyst|senior\s+analyst|graduate\s+analyst|de&a\s+associate|biu)\b",
            r"^analyst$",
            r"^analytics$",
        ),
    ):
        return ("Data", "Data Analyst")

    # 8. Software Engineering
    if _has_any(
        p,
        (
            r"\b(?:sde|swe|software|developer|programmer|member\s+of\s+technical\s+staff|computer\s+scientist|frontier\s+engineer|forward\s+deployed)\b",
            r"\b(?:frontend|front\s+end|full\s*stack|fullstack|backend|back\s+end|devops|cloud\s+engineer|blockchain)\b",
            r"\b(?:cyber\s*security|cybersecurity|cyber\s+engineer|sdet|infrastructure\s+(?:engineer|associate))\b",
            r"\b(?:systems?\s+engineer|system\s+analyst|application\s+engineer|it\s+engineering|nylp\s*[–-]\s*technology|executive\s+trainee\s*[-–]\s*it)\b",
            r"\b(?:engineer\s+(?:in\s+)?engineering\s+development|associate\s+in\s+engineer\s+development|project\s+engineer|elite\s+technology\s+engineer|exceller|app\s+mod|associate\s+cti|ctio\s+associate|associate\s+ait)\b",
            r"\b(?:engineer\s*[-–]\s*sw|associate\s+engineer\s*[-–]\s*sw|algorithm\s+engineer|gis\s+developer)\b",
        ),
    ):
        if _has_any(p, (r"\b(?:frontend|front\s+end|full\s*stack|fullstack|react)\b",)):
            return ("Software", "Frontend / Full-Stack")
        if _has_any(p, (r"\b(?:backend|back\s+end|golang|blockchain)\b",)):
            return ("Software", "Backend")
        if _has_any(p, (r"\b(?:devops|cloud|infrastructure)\b",)):
            return ("Software", "DevOps / Cloud")
        if _has_any(p, (r"\b(?:cyber|security|sdet|test)\b",)):
            return ("Software", "Security / QA")
        if _has_any(p, (r"\b(?:systems?\s+engineer|system\s+software|aosp|android\s+platform|device\s+platform|c\+\+|hpc)\b",)):
            return ("Software", "Systems / Embedded")
        return ("Software", "SDE / SWE")

    # 9. Remaining Core Engineering (e.g., generic "Engineer", "Senior Engineer", "Product Engineer", "Research Engineer")
    if _has_any(
        p,
        (
            r"\b(?:core\s+engineer|research\s+engineer|product\s+applications?\s+engineer|product\s+engineer|senior\s+engineer|associate\s+engineer)\b",
            r"^engineer$",
        ),
    ):
        if "data science/ ai/ ml" in r and "core engineer" in p:
            if _GENAI_SIGNAL_RE.search(f):
                return ("AI", "GenAI / LLM / RAG")
            if _has_any(f, (r"\b(?:quantitative|trading|options|derivatives)\b",)):
                return ("Quant & Finance", "Quant Researcher")
            return ("Software", "SDE / SWE")
        if _has_any(r, (r"core\s+engineering|manufacturing|oil\s*&\s*gas|construction|design|biomedical",)):
            return ("Core Engineering", "General Engineering")
        if "it / software" in r:
            return ("Software", "SDE / SWE")
        return ("Core Engineering", "General Engineering")

    # 10. Other / Academics / Operations / Marketing
    if _has_any(p, (r"\b(?:faculty|professor|subject\s+matter\s+expert)\b", r"^scientist")) or "academics/research" in r:
        return ("Other", "Research / Academics")

    if _has_any(p, (r"\b(?:operations\s+manager|planning|procurement|contracts|quality|scm)\b",)):
        return ("Other", "Operations / Supply Chain")

    if _has_any(p, (r"\b(?:marketing|retention|business\s+developer|copywriting|content\s+generalist)\b",)):
        return ("Other", "Sales / Marketing / Growth")

    # 11. Fallback to role_text + full_text signals for generic titles ("Associate", "Manager I", "Young Leader")
    if _has_any(f, (r"\b(?:quantitative|algorithmic\s+trading|derivatives)\b",)):
        return ("Quant & Finance", "Quant / Desk Analyst")
    if _GENAI_SIGNAL_RE.search(f):
        return ("AI", "GenAI / LLM / RAG")
    if "data science/ ai/ ml" in r:
        return ("ML", "ML Engineer")
    if "analytics" in r:
        return ("Data", "Data Analyst")
    if "it / software" in r:
        return ("Software", "SDE / SWE")
    if _has_any(r, (r"core\s+engineering|manufacturing|oil\s*&\s*gas|construction",)):
        return ("Core Engineering", "General Engineering")
    if _has_any(r, (r"management|finance\s*&\s*consulting",)):
        return ("Product & Consulting", "Management / Strategy Consulting")

    return ("Other", "General")


def compute_skill_combos(
    skill_lists: list[list[str]], limit: int = 20
) -> list[dict]:
    """Computes top co-occurring skill pairs across a collection of skill lists."""
    pair_counts: Counter = Counter()
    for skills in skill_lists:
        unique_sorted = sorted(set(skills))
        for a, b in combinations(unique_sorted, 2):
            pair_counts[(a, b)] += 1
    return [
        {"pair": f"{a} + {b}", "skill_a": a, "skill_b": b, "count": cnt}
        for (a, b), cnt in pair_counts.most_common(limit)
    ]
_USER_SKILL_NOISE = {
    "skills", "technical skills", "programming languages", "languages", "frameworks",
    "libraries", "tools", "databases", "platforms", "technologies", "soft skills",
    "experience", "projects", "education", "summary", "objective", "certifications",
    "proficient", "familiar", "with", "and", "or", "etc", "knowledge", "working",
}


def extract_skills_from_user_input(text: str) -> list[str]:
    """Extract canonical catalog skills PLUS custom comma/newline/bullet skill tokens pasted by a user."""
    if not text or not text.strip():
        return []

    canonical_hits = extract_skills(text)
    seen_lower = {s.lower() for s in canonical_hits}
    merged = list(canonical_hits)

    # Also parse structured skill lists (comma, pipe, semicolon, bullet, or newline separated)
    # Strip section prefixes like "Languages: Python, Rust"
    cleaned_lines = []
    for raw_line in text.splitlines():
        line = re.sub(r"^[A-Za-z &/]{2,30}:\s*", "", raw_line.strip())
        if line:
            cleaned_lines.append(line)
    normalized_block = "\n".join(cleaned_lines)

    # Only treat un-whitelisted tokens as skills when input looks like a delimited skill list (not a long essay)
    tokens = re.split(r"[,|;\n??\t]+", normalized_block)
    for tok in tokens:
        cand = re.sub(r"^[-*??\s]+|[\s.]+$", "", tok).strip()
        if not cand or (len(cand) < 2 and cand not in {"C", "R"}) or len(cand) > 35:
            continue
        if len(cand.split()) > 4:
            continue
        low = cand.lower()
        if low in _USER_SKILL_NOISE or low in seen_lower:
            continue
        # Map known aliases if present, otherwise keep user's custom off-campus skill as-is
        mapped = CANONICAL_SKILL_MAP.get(low, cand)
        if mapped.lower() not in seen_lower:
            seen_lower.add(mapped.lower())
            merged.append(mapped)

    return merged
