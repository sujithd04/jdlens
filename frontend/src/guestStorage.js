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
  LEARNING_QUEUE: "jdlens_guest_learning_queue",
  RESUMES: "jdlens_guest_resumes",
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

// --- Learning Queue ---
function sortLearningQueue(list) {
  return [...list].sort((a, b) => {
    const tagCmp = (a.role_tag || "General").localeCompare(b.role_tag || "General");
    if (tagCmp !== 0) return tagCmp;
    const orderCmp = (a.sort_order ?? 0) - (b.sort_order ?? 0);
    if (orderCmp !== 0) return orderCmp;
    return (a.id ?? 0) - (b.id ?? 0);
  });
}

function normalizeTagOrder(list, roleTag) {
  const tag = (roleTag || "General").trim() || "General";
  const inTag = list
    .filter((it) => (it.role_tag || "General") === tag)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || (a.id ?? 0) - (b.id ?? 0));
  const orderMap = new Map();
  inTag.forEach((it, idx) => orderMap.set(it.id, idx));
  return list.map((it) =>
    orderMap.has(it.id) ? { ...it, role_tag: tag, sort_order: orderMap.get(it.id) } : it
  );
}

export function getGuestLearningQueue() {
  const arr = readJson(GUEST_KEYS.LEARNING_QUEUE, []);
  if (!Array.isArray(arr)) return [];
  return sortLearningQueue(arr);
}

export function addGuestLearningItem({
  skill_name,
  role_tag = "General",
  priority = "medium",
  notes = "",
  source_proforma_id = null,
  position = "bottom",
} = {}) {
  const cleanedName = String(skill_name || "").trim();
  const tag = String(role_tag || "General").trim() || "General";
  const current = getGuestLearningQueue();
  const existing = current.find(
    (it) => String(it.skill_name || "").trim().toLowerCase() === cleanedName.toLowerCase()
  );
  if (existing) {
    return { item: existing, already_exists: true };
  }

  const now = new Date().toISOString();
  const item = {
    id: Date.now() + Math.floor(Math.random() * 1000),
    skill_name: cleanedName,
    role_tag: tag,
    status: "to_learn",
    priority: priority || "medium",
    notes: notes || "",
    source_proforma_id: source_proforma_id ?? null,
    sort_order: 0,
    created_at: now,
    updated_at: now,
  };

  const inTag = current
    .filter((it) => (it.role_tag || "General") === tag)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || (a.id ?? 0) - (b.id ?? 0));
  const others = current.filter((it) => (it.role_tag || "General") !== tag);

  let insertIdx = inTag.length;
  if (position === "top") {
    insertIdx = 0;
  } else if (typeof position === "number" && Number.isFinite(position)) {
    insertIdx = Math.max(0, Math.min(Math.floor(position), inTag.length));
  }
  inTag.splice(insertIdx, 0, item);

  const normalizedTag = inTag.map((it, idx) => ({ ...it, sort_order: idx }));
  const nextItem = normalizedTag.find((it) => it.id === item.id) || item;
  const next = sortLearningQueue([...others, ...normalizedTag]);
  writeJson(GUEST_KEYS.LEARNING_QUEUE, next);
  return { item: nextItem, already_exists: false };
}

export function updateGuestLearningItem(id, patch = {}) {
  const numId = Number(id);
  const current = getGuestLearningQueue();
  let updated = null;
  let next = current.map((it) => {
    if (Number(it.id) !== numId) return it;
    updated = {
      ...it,
      ...(patch.role_tag !== undefined ? { role_tag: String(patch.role_tag || "General").trim() || "General" } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
      ...(patch.sort_order !== undefined ? { sort_order: patch.sort_order } : {}),
      updated_at: new Date().toISOString(),
    };
    return updated;
  });
  if (updated && patch.role_tag !== undefined) {
    next = normalizeTagOrder(next, updated.role_tag);
    updated = next.find((it) => Number(it.id) === numId) || updated;
  }
  next = sortLearningQueue(next);
  writeJson(GUEST_KEYS.LEARNING_QUEUE, next);
  return updated;
}

export function deleteGuestLearningItem(id) {
  const numId = Number(id);
  const next = getGuestLearningQueue().filter((it) => Number(it.id) !== numId);
  writeJson(GUEST_KEYS.LEARNING_QUEUE, next);
  return next;
}

export function reorderGuestLearningQueue(items = []) {
  const updates = new Map();
  (items || []).forEach((u) => {
    if (u && u.id != null) {
      updates.set(Number(u.id), u);
    }
  });
  const next = sortLearningQueue(
    getGuestLearningQueue().map((it) => {
      const u = updates.get(Number(it.id));
      if (!u) return it;
      return {
        ...it,
        ...(u.role_tag !== undefined ? { role_tag: String(u.role_tag || "General").trim() || "General" } : {}),
        ...(u.sort_order !== undefined ? { sort_order: u.sort_order } : {}),
        updated_at: new Date().toISOString(),
      };
    })
  );
  writeJson(GUEST_KEYS.LEARNING_QUEUE, next);
  return next;
}

// --- Resumes (text-only metadata, max 5) ---
const MAX_GUEST_RESUMES = 5;

export function getGuestResumes() {
  const arr = readJson(GUEST_KEYS.RESUMES, []);
  return Array.isArray(arr) ? arr : [];
}

export function addGuestResume({
  label = "",
  filename = "resume.pdf",
  page_count = 1,
  tech_skills_text = "",
  extracted_skills = [],
} = {}) {
  const current = getGuestResumes();
  if (current.length >= MAX_GUEST_RESUMES) {
    throw new Error(`Maximum ${MAX_GUEST_RESUMES} resumes allowed. Delete one before uploading.`);
  }
  const now = new Date().toISOString();
  const cleanLabel =
    String(label || "").trim().slice(0, 80) ||
    String(filename || "Resume").replace(/\.pdf$/i, "").slice(0, 80) ||
    "Resume";
  const record = {
    id: Date.now() + Math.floor(Math.random() * 1000),
    label: cleanLabel,
    filename: String(filename || "resume.pdf"),
    page_count: Number(page_count) || 1,
    tech_skills_text: String(tech_skills_text || ""),
    extracted_skills: Array.isArray(extracted_skills) ? extracted_skills : [],
    is_active: true,
    created_at: now,
    updated_at: now,
  };
  const next = [
    record,
    ...current.map((r) => ({ ...r, is_active: false })),
  ];
  writeJson(GUEST_KEYS.RESUMES, next);
  return record;
}

export function deleteGuestResume(id) {
  const numId = Number(id);
  const next = getGuestResumes().filter((r) => Number(r.id) !== numId);
  writeJson(GUEST_KEYS.RESUMES, next);
  return next;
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