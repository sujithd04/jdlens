/**
 * Client-side localStorage persistence for per-visitor state (no login required).
 */

export const GUEST_KEYS = {
  VISITOR_ID: "jdlens_visitor_id",
  INITIALIZED: "jdlens_guest_initialized",
  SKILLS: "jdlens_guest_skills",
  STARS: "jdlens_guest_stars",
  NOTES: "jdlens_guest_notes",
  CUSTOM_JDS: "jdlens_guest_custom_jds",
};

export const DEFAULT_SAMPLE_SKILLS = [
  "AWS",
  "C++",
  "Docker",
  "FastAPI",
  "Kubernetes",
  "LangChain",
  "PostgreSQL",
  "PyTorch",
  "Python",
  "RAG",
  "React",
  "Redis",
  "REST APIs",
  "SQL",
  "TypeScript",
];

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function generateUuid() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    const v = ch === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function getOrCreateVisitorId() {
  try {
    const existing = (localStorage.getItem(GUEST_KEYS.VISITOR_ID) || "").trim();
    if (UUID_RE.test(existing)) return existing;
    const fresh = generateUuid();
    localStorage.setItem(GUEST_KEYS.VISITOR_ID, fresh);
    return fresh;
  } catch {
    return generateUuid();
  }
}

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota/privacy errors
  }
}

function ensureInitialized() {
  try {
    if (localStorage.getItem(GUEST_KEYS.INITIALIZED) === "true") return;
    localStorage.setItem(GUEST_KEYS.INITIALIZED, "true");
    if (localStorage.getItem(GUEST_KEYS.SKILLS) === null) {
      const sortedDefaults = [...DEFAULT_SAMPLE_SKILLS].sort((a, b) =>
        a.localeCompare(b)
      );
      writeJson(GUEST_KEYS.SKILLS, sortedDefaults);
    }
  } catch {
    // ignore storage errors
  }
}

// --- Skills ---
export function getGuestSkills() {
  ensureInitialized();
  const arr = readJson(GUEST_KEYS.SKILLS, []);
  return Array.isArray(arr) ? arr : [];
}

export function setGuestSkills(skills) {
  try {
    localStorage.setItem(GUEST_KEYS.INITIALIZED, "true");
  } catch {
    // ignore storage errors
  }
  const uniqueSorted = Array.from(new Set((skills || []).filter(Boolean))).sort(
    (a, b) => a.localeCompare(b)
  );
  writeJson(GUEST_KEYS.SKILLS, uniqueSorted);
  return uniqueSorted;
}

export function toggleGuestSkill(skillName, known) {
  const current = new Set(getGuestSkills());
  if (known) current.add(skillName);
  else current.delete(skillName);
  return setGuestSkills(Array.from(current));
}

// --- Starred JDs ---
export function getGuestStars() {
  const arr = readJson(GUEST_KEYS.STARS, []);
  return Array.isArray(arr) ? arr.map(Number).filter((n) => !Number.isNaN(n)) : [];
}

export function isGuestStarred(jdId) {
  return getGuestStars().includes(Number(jdId));
}

export function toggleGuestStar(jdId, nextStarred) {
  const id = Number(jdId);
  const current = new Set(getGuestStars());
  if (nextStarred) current.add(id);
  else current.delete(id);
  const next = Array.from(current);
  writeJson(GUEST_KEYS.STARS, next);
  return next;
}

// --- Personal Notes ---
export function getGuestNotes() {
  const map = readJson(GUEST_KEYS.NOTES, {});
  return map && typeof map === "object" && !Array.isArray(map) ? map : {};
}

export function getGuestNote(jdId) {
  const map = getGuestNotes();
  return String(map[String(jdId)] || "");
}

export function setGuestNote(jdId, note) {
  const map = getGuestNotes();
  const key = String(jdId);
  if (note && note.trim()) {
    map[key] = note;
  } else {
    delete map[key];
  }
  writeJson(GUEST_KEYS.NOTES, map);
  return map;
}

// --- Custom JDs ---
export function getGuestCustomJds() {
  const arr = readJson(GUEST_KEYS.CUSTOM_JDS, []);
  return Array.isArray(arr) ? arr : [];
}

export function addGuestCustomJd(jd) {
  const current = getGuestCustomJds();
  const id = Date.now();
  const reqSkills = Array.isArray(jd.required_skills) ? jd.required_skills : [];
  const prefSkills = Array.isArray(jd.preferred_skills) ? jd.preferred_skills : [];
  const allSkills = Array.from(new Set([...reqSkills, ...prefSkills]));

  const record = {
    id,
    source: "custom",
    company_name: jd.company_name || "",
    role: jd.role || "",
    profile_category: jd.profile_category || "Other",
    sub_profile: jd.sub_profile || "Custom",
    package_info: jd.package_info || "",
    location: jd.location || "",
    deadline: jd.deadline || "",
    eligibility: jd.eligibility || "",
    skills: allSkills,
    required_skills: reqSkills,
    preferred_skills: prefSkills,
    clean_text: jd.full_text || "",
    full_text: jd.full_text || "",
    origin: jd.source || "Custom",
    created_at: new Date().toISOString(),
  };

  const next = [record, ...current];
  writeJson(GUEST_KEYS.CUSTOM_JDS, next);
  return record;
}

export function getGuestCustomJdById(id) {
  const numId = Number(id);
  return getGuestCustomJds().find((item) => Number(item.id) === numId) || null;
}

// --- Reset ---
export function clearAllGuestData() {
  try {
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith("jdlens_guest_")) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
    localStorage.setItem(GUEST_KEYS.INITIALIZED, "true");
    writeJson(GUEST_KEYS.SKILLS, []);
    const freshVisitorId = generateUuid();
    localStorage.setItem(GUEST_KEYS.VISITOR_ID, freshVisitorId);
  } catch {
    // ignore storage errors
  }
}