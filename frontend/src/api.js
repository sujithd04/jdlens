import { getOrCreateVisitorId } from "./guestStorage";

const API_BASE = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:8000";
const TOKEN_KEY = "jdlens_auth_token";
const USER_KEY = "jdlens_cached_user";

export function getAuthToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function setAuthToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

export function getCachedUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setCachedUser(user) {
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
    else localStorage.removeItem(USER_KEY);
  } catch {
    // ignore storage errors
  }
}

export function clearAuthToken() {
  setAuthToken("");
  setCachedUser(null);
}

async function request(path, options = {}) {
  const token = getAuthToken();
  const visitorId = getOrCreateVisitorId();
  const hasBody = options.body !== undefined;
  const headers = {
    ...(hasBody ? { "Content-Type": "application/json" } : {}),
    "X-Visitor-Id": visitorId,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  if (options.body instanceof FormData) { delete headers["Content-Type"]; }
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const errBody = await res.json();
      if (errBody?.detail) detail = errBody.detail;
    } catch {
      // Ignore non-JSON error body
    }

    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }

  return res.json();
}

export const api = {
  health: () => request("/api/health"),
  getAuthStatus: () => request("/api/auth/status"),
  getMe: () => request("/api/auth/me"),
  register: ({ username, password }) =>
    request("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  login: ({ username, password }) =>
    request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  logout: () => request("/api/auth/logout", { method: "POST" }),
  listUsers: () => request("/api/auth/admin/users"),
  updateUserStatus: (userId, action) =>
    request(`/api/auth/admin/users/${userId}/${action}`, { method: "POST" }),
  getRoadmapNotes: () => request("/api/auth/admin/roadmap-notes"),
  saveRoadmapNotes: (notes) =>
    request("/api/auth/admin/roadmap-notes", {
      method: "PUT",
      body: JSON.stringify({ notes }),
    }),
  deleteUser: (userId) =>
    request(`/api/auth/admin/users/${userId}`, { method: "DELETE" }),

  listProformas: (params = {}) => {
    const qs = new URLSearchParams(
      Object.entries(params).filter(
        ([, v]) => v !== "" && v !== false && v != null
      )
    ).toString();
    return request(`/api/proformas${qs ? `?${qs}` : ""}`);
  },
  getDetail: (source, id) => request(`/api/proformas/${source}/${id}`),
  updateTracking: (id, body) =>
    request(`/api/proformas/${id}/tracking`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
    parseJD: ({ file = null, text = "" }) => {
    const form = new FormData();
    if (file) form.append("file", file);
    if (text && text.trim()) form.append("text", text.trim());
    return request("/api/jds/parse", {
      method: "POST",
      body: form,
    });
  },
  addCustomJD: (body) =>
    request("/api/proformas/custom", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  getAnalytics: ({ profile = "All", sub_profile = "All" } = {}) => {
    const qs = new URLSearchParams({ profile, sub_profile }).toString();
    return request(`/api/analytics/summary?${qs}`);
  },
  toggleSkill: (skill_name, known) =>
    request("/api/analytics/user-skills", {
      method: "POST",
      body: JSON.stringify({ skill_name, known }),
    }),
  syncUserSkillsBulk: (skills, mode = "add") =>
    request("/api/analytics/user-skills/bulk", {
      method: "POST",
      body: JSON.stringify({ skills, mode }),
    }),
  getAllSkills: () => request("/api/analytics/all-skills"),
  checkCustomCombo: ({ skills, profile = "All", sub_profile = "All" }) =>
    request("/api/analytics/custom-combo", {
      method: "POST",
      body: JSON.stringify({ skills, profile, sub_profile }),
    }),

  extractSkillsFromText: (text) =>
    request("/api/matcher/extract-from-text", {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  checkMatch: ({ user_skills, source = "ras", item_id }) =>
    request("/api/matcher/check", {
      method: "POST",
      body: JSON.stringify({ user_skills, source, item_id }),
    }),
  rankMatches: ({
    user_skills,
    profile = "All",
    sub_profile = "All",
    starred_only = false,
    limit = 50,
  }) =>
    request("/api/matcher/rank", {
      method: "POST",
      body: JSON.stringify({
        user_skills,
        profile,
        sub_profile,
        starred_only,
        limit,
      }),
    }),
  getLearningQueue: () => request("/api/learning-queue"),
  addLearningQueueItem: (body) =>
    request("/api/learning-queue", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateLearningQueueItem: (id, body) =>
    request(`/api/learning-queue/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteLearningQueueItem: (id) =>
    request(`/api/learning-queue/${id}`, {
      method: "DELETE",
    }),
  promoteLearningQueueItem: (id) =>
    request(`/api/learning-queue/${id}/promote`, {
      method: "POST",
    }),
  reorderLearningQueue: (items) =>
    request("/api/learning-queue/reorder", {
      method: "POST",
      body: JSON.stringify({ items }),
    }),
  getLearningQueueDemand: (skills, starred_ids = []) =>
    request("/api/learning-queue/demand", {
      method: "POST",
      body: JSON.stringify({ skills, starred_ids }),
    }),

  getResumes: () => request("/api/resumes"),
  uploadResumePdf: (file, label = "") => {
    const form = new FormData();
    form.append("file", file);
    if (label && label.trim()) form.append("label", label.trim());
    return request("/api/resumes/upload", {
      method: "POST",
      body: form,
    });
  },
  deleteResume: (id) =>
    request(`/api/resumes/${id}`, {
      method: "DELETE",
    }),
  parsePublicResumePdf: (file) => {
    const form = new FormData();
    form.append("file", file);
    return request("/api/public/parse-resume", {
      method: "POST",
      body: form,
    });
  },

  streamChat: (opts) => streamChat(opts),
};

export async function streamChat({
  query,
  profile = "All",
  onEvent,
  signal,
}) {
  const token = getAuthToken();
  const visitorId = getOrCreateVisitorId();
  const res = await fetch(`${API_BASE}/api/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Visitor-Id": visitorId,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ query, profile }),
    signal,
  });

  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const errBody = await res.json();
      if (errBody?.detail) detail = errBody.detail;
    } catch {
      // Ignore non-JSON error body
    }

    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }

  if (!res.body) {
    throw new Error("Streaming response body is unavailable.");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  const processBlock = (block) => {
    const lines = block.split(/\r?\n/);
    const dataLines = [];
    for (const line of lines) {
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    const raw = dataLines.join("\n").trim();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      if (onEvent) onEvent(parsed);
    } catch {
      // Ignore malformed SSE frame
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split(/\r?\n\r?\n/);
    buffer = parts.pop() || "";
    for (const part of parts) {
      if (part.trim()) processBlock(part);
    }
  }

  buffer += decoder.decode();
  if (buffer.trim()) {
    processBlock(buffer);
  }
}