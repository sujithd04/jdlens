import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  Bot,
  ClipboardCopy,
  Compass,
  FileCheck2,
  Loader2,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Radar,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import { api, getAuthToken } from "./api";
import {
  addGuestLearningItem,
  clearAllGuestData,
  deleteGuestLearningItem,
  getGuestLearningQueue,
  getGuestSkills,
  getGuestStars,
  reorderGuestLearningQueue,
  setGuestSkills,
  updateGuestLearningItem,
} from "./guestStorage";
import AnalyticsTab from "./components/AnalyticsTab";
import ExplorerTab from "./components/ExplorerTab";
import MatcherTab from "./components/MatcherTab";
import LearningQueueTab from "./components/LearningQueueTab";
import AddJdModal from "./components/AddJdModal";
import CopySkillsModal from "./components/CopySkillsModal";
import RagChatTab from "./components/RagChatTab";
import AdminTab from "./components/AdminTab";

const BASE_NAV_ITEMS = [
  { id: "analytics", label: "Market Overview", icon: Radar },
  { id: "explorer", label: "JD Explorer", icon: Compass },
  { id: "matcher", label: "Skill Matcher", icon: FileCheck2 },
  { id: "learning-queue", label: "Learning Queue", icon: BookOpen },
  { id: "rag-chat", label: "JDPilot", icon: Bot },
];

function readJsonCache(key, fallback = null) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonCache(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

function applyKnownSkillsToSummary(summary, skills) {
  if (!summary) return summary;
  const knownSet = new Set(skills || []);
  const updatedTop = (summary.top_20_skills || []).map((s) => ({
    ...s,
    known: knownSet.has(s.name),
  }));
  const totalWeight = updatedTop.reduce((acc, s) => acc + s.count, 0);
  const knownWeight = updatedTop
    .filter((s) => s.known)
    .reduce((acc, s) => acc + s.count, 0);
  const nextReadiness = totalWeight
    ? Math.round((knownWeight / totalWeight) * 1000) / 10
    : 0;
  return {
    ...summary,
    all_known_skills: Array.from(knownSet).sort((a, b) => a.localeCompare(b)),
    top_20_skills: updatedTop,
    readiness_pct: nextReadiness,
  };
}

export default function App() {
  const [knownSkills, setKnownSkills] = useState(() => getGuestSkills());
  const [analyticsSnapshot, setAnalyticsSnapshot] = useState(() =>
    applyKnownSkillsToSummary(
      readJsonCache("jdlens_guest_summary", null),
      getGuestSkills()
    )
  );
  const [allCatalogSkills, setAllCatalogSkills] = useState(() =>
    readJsonCache("jdlens_catalog_skills", [])
  );
  const [learningQueue, setLearningQueue] = useState([]);
  const [learningQueueLoading, setLearningQueueLoading] = useState(false);

  const isAuthed = Boolean(getAuthToken());
  const [refreshKey, setRefreshKey] = useState(0);

  const loadLearningQueue = useCallback(async () => {
    setLearningQueueLoading(true);
    try {
      if (isAuthed) {
        const res = await api.getLearningQueue();
        setLearningQueue(Array.isArray(res?.items) ? res.items : []);
      } else {
        const localItems = getGuestLearningQueue();
        if (localItems.length === 0) {
          setLearningQueue([]);
          return;
        }
        try {
          const skills = localItems.map((it) => it.skill_name).filter(Boolean);
          const demandRes = await api.getLearningQueueDemand(skills, getGuestStars());
          const demandMap = demandRes?.demand || {};
          setLearningQueue(
            localItems.map((it) => {
              const d = demandMap[it.skill_name] || demandMap[(it.skill_name || "").toLowerCase()] || {};
              return {
                ...it,
                asked_by_count: d.asked_by_count ?? it.asked_by_count ?? 0,
                starred_demand_count: d.starred_demand_count ?? it.starred_demand_count ?? 0,
              };
            })
          );
        } catch {
          setLearningQueue(
            localItems.map((it) => ({
              ...it,
              asked_by_count: it.asked_by_count ?? 0,
              starred_demand_count: it.starred_demand_count ?? 0,
            }))
          );
        }
      }
    } catch {
      // keep existing queue on transient failure
    } finally {
      setLearningQueueLoading(false);
    }
  }, [isAuthed]);

  useEffect(() => {
    loadLearningQueue();
  }, [loadLearningQueue, refreshKey]);

  const [pendingUserCount, setPendingUserCount] = useState(0);
  const [backendStatus, setBackendStatus] = useState("checking"); // checking | ready | waking | unreachable
  const [bannerDismissed, setBannerDismissed] = useState(false);

  const [activeTab, setActiveTab] = useState("analytics");
  const [addJdOpen, setAddJdOpen] = useState(false);
  const [copyModalScope, setCopyModalScope] = useState(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem("jdlens-sidebar-collapsed") === "true";
    } catch {
      return false;
    }
  });

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("jdlens-sidebar-collapsed", next ? "true" : "false");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);
  const [isDark, setIsDark] = useState(() => {
    try {
      return localStorage.getItem("jdlens-theme") === "dark";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
    try {
      localStorage.setItem("jdlens-theme", isDark ? "dark" : "light");
    } catch {
      // ignore storage errors
    }
  }, [isDark]);

  const toggleTheme = useCallback(() => {
    setIsDark((prev) => !prev);
  }, []);

  const [explorerInitialFilter, setExplorerInitialFilter] = useState(null);
  const [explorerFilterTrigger, setExplorerFilterTrigger] = useState(0);
  const [explorerTarget, setExplorerTarget] = useState(null);
  const [explorerTargetTrigger, setExplorerTargetTrigger] = useState(0);

  const [matcherTarget, setMatcherTarget] = useState(null);
  const [matcherTargetTrigger, setMatcherTargetTrigger] = useState(0);

  const checkBackendHealth = useCallback(async () => {
    setBackendStatus("checking");
    setBannerDismissed(false);
    const wakeTimer = setTimeout(() => {
      setBackendStatus((prev) => (prev === "checking" ? "waking" : prev));
    }, 3000);

    try {
      await api.health();
      clearTimeout(wakeTimer);
      setBackendStatus("ready");
    } catch {
      clearTimeout(wakeTimer);
      setBackendStatus("unreachable");
    }
  }, []);

  useEffect(() => {
    checkBackendHealth();
  }, [checkBackendHealth]);

  useEffect(() => {
    let cancelled = false;
    if (allCatalogSkills.length === 0) {
      api
        .getAllSkills()
        .then((res) => {
          if (!cancelled && Array.isArray(res?.skills)) {
            setAllCatalogSkills(res.skills);
            writeJsonCache("jdlens_catalog_skills", res.skills);
          }
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [allCatalogSkills.length]);

  const handleResetLocalData = useCallback(() => {
    clearAllGuestData();
    setKnownSkills([]);
    setLearningQueue([]);
    setAnalyticsSnapshot((prev) => applyKnownSkillsToSummary(prev, []));
    setExplorerInitialFilter(null);
    setExplorerTarget(null);
    setMatcherTarget(null);
    setRefreshKey((n) => n + 1);
  }, []);

  const handleAnalyticsLoaded = useCallback((summary) => {
    const guestSkills = getGuestSkills();
    const synced = applyKnownSkillsToSummary(summary, guestSkills);
    setAnalyticsSnapshot(synced);
    setKnownSkills(guestSkills);
    if (synced && synced.filtered_count === synced.total_proformas) {
      writeJsonCache("jdlens_guest_summary", synced);
    }
  }, []);

  const handleKnownSkillsUpdated = useCallback((nextSkills) => {
    const normalized = setGuestSkills(nextSkills || []);
    setKnownSkills(normalized);
    setAnalyticsSnapshot((prev) => {
      if (!prev) return prev;
      const updated = applyKnownSkillsToSummary(prev, normalized);
      if (updated.filtered_count === updated.total_proformas) {
        writeJsonCache("jdlens_guest_summary", updated);
      }
      return updated;
    });
  }, []);

  const handleAddToQueue = useCallback(
    async ({
      skill_name,
      role_tag = "General",
      priority = "medium",
      notes = "",
      source_proforma_id = null,
      position = "bottom",
    }) => {
      const cleaned = String(skill_name || "").trim();
      if (!cleaned) return null;
      if (isAuthed) {
        const res = await api.addLearningQueueItem({
          skill_name: cleaned,
          role_tag,
          priority,
          notes,
          source_proforma_id,
          position,
        });
        await loadLearningQueue();
        return res;
      }
      const res = addGuestLearningItem({
        skill_name: cleaned,
        role_tag,
        priority,
        notes,
        source_proforma_id,
        position,
      });
      await loadLearningQueue();
      return res;
    },
    [isAuthed, loadLearningQueue]
  );

  const handleUpdateQueueItem = useCallback(
    async (id, patch) => {
      if (isAuthed) {
        const res = await api.updateLearningQueueItem(id, patch);
        if (res?.item) {
          setLearningQueue((prev) =>
            prev.map((it) => (it.id === id ? res.item : it))
          );
        }
        return res;
      }
      const updated = updateGuestLearningItem(id, patch);
      if (updated) {
        setLearningQueue((prev) =>
          prev.map((it) => (it.id === id ? { ...it, ...updated } : it))
        );
      }
      return { item: updated };
    },
    [isAuthed]
  );

  const handleDeleteQueueItem = useCallback(
    async (id) => {
      if (isAuthed) {
        await api.deleteLearningQueueItem(id);
      } else {
        deleteGuestLearningItem(id);
      }
      setLearningQueue((prev) => prev.filter((it) => it.id !== id));
    },
    [isAuthed]
  );

  const handlePromoteQueueItem = useCallback(
    async (item) => {
      const matchCanonical = allCatalogSkills.find(
        (sk) => sk.toLowerCase() === String(item.skill_name || "").trim().toLowerCase()
      );
      if (isAuthed) {
        const res = await api.promoteLearningQueueItem(item.id);
        if (res?.item) {
          setLearningQueue((prev) =>
            prev.map((it) => (it.id === item.id ? res.item : it))
          );
        }
        if (res?.added_to_known && res?.canonical_skill) {
          handleKnownSkillsUpdated(Array.from(new Set([...knownSkills, res.canonical_skill])));
        }
        return res;
      }
      const updated = updateGuestLearningItem(item.id, { status: "done" });
      setLearningQueue((prev) =>
        prev.map((it) => (it.id === item.id ? { ...it, ...updated, status: "done" } : it))
      );
      if (matchCanonical) {
        handleKnownSkillsUpdated(Array.from(new Set([...knownSkills, matchCanonical])));
        return { item: updated, added_to_known: true, canonical_skill: matchCanonical };
      }
      return { item: updated, added_to_known: false, canonical_skill: null };
    },
    [allCatalogSkills, handleKnownSkillsUpdated, isAuthed, knownSkills]
  );

  const handleReorderQueue = useCallback(
    async (payload, nextItems) => {
      setLearningQueue(nextItems);
      if (isAuthed) {
        try {
          const res = await api.reorderLearningQueue(payload);
          if (Array.isArray(res?.items)) {
            setLearningQueue(res.items);
          }
        } catch (err) {
          await loadLearningQueue();
          throw err;
        }
        return;
      }
      const reordered = reorderGuestLearningQueue(payload);
      const demandMap = new Map(
        learningQueue.map((it) => [
          it.id,
          {
            asked_by_count: it.asked_by_count ?? 0,
            starred_demand_count: it.starred_demand_count ?? 0,
          },
        ])
      );
      setLearningQueue(
        reordered.map((it) => ({
          ...it,
          ...(demandMap.get(it.id) || { asked_by_count: 0, starred_demand_count: 0 }),
        }))
      );
    },
    [isAuthed, learningQueue, loadLearningQueue]
  );

  const queuedSkillSet = useMemo(
    () =>
      new Set(
        learningQueue.map((it) => String(it.skill_name || "").trim().toLowerCase())
      ),
    [learningQueue]
  );

  const activeQueueCount = useMemo(
    () => learningQueue.filter((it) => it.status !== "done").length,
    [learningQueue]
  );

  const handleExploreSkill = useCallback(
    ({ skill = "", skills = [], profile = "All", subProfile = "All" }) => {
      const normalizedSkills =
        Array.isArray(skills) && skills.length > 0
          ? skills
          : skill
          ? [skill]
          : [];
      setExplorerInitialFilter({
        skill: normalizedSkills.length === 1 ? normalizedSkills[0] : "",
        skills: normalizedSkills,
        profile,
        subProfile,
      });
      setExplorerFilterTrigger((n) => n + 1);
      setActiveTab("explorer");
    },
    []
  );

  const handleCheckResumeMatch = useCallback((target) => {
    setMatcherTarget(target);
    setMatcherTargetTrigger((n) => n + 1);
    setActiveTab("matcher");
  }, []);

  const handleOpenProforma = useCallback(({ source = "ras", id }) => {
    setExplorerTarget({ source, id });
    setExplorerTargetTrigger((n) => n + 1);
    setActiveTab("explorer");
  }, []);

  const handleDataChanged = useCallback(() => {
    setRefreshKey((n) => n + 1);
  }, []);

  const navItems = useMemo(() => {
    if (import.meta.env.VITE_ENABLE_ADMIN === "true") {
      return [
        ...BASE_NAV_ITEMS,
        { id: "admin", label: "Admin", icon: ShieldCheck },
      ];
    }
    return BASE_NAV_ITEMS;
  }, []);

  const profileCounts = useMemo(
    () => analyticsSnapshot?.profile_counts || [],
    [analyticsSnapshot]
  );

  const availableSkills = useMemo(() => {
    const set = new Set([...allCatalogSkills, ...knownSkills]);
    (analyticsSnapshot?.top_20_skills || []).forEach((s) => {
      if (s?.name) set.add(s.name);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allCatalogSkills, knownSkills, analyticsSnapshot]);

  const readinessPct =
    analyticsSnapshot?.readiness_pct != null
      ? Math.round(Number(analyticsSnapshot.readiness_pct) || 0)
      : null;

  const totalJds = analyticsSnapshot?.total_proformas ?? 121;

  const coldStartBanner =
    !bannerDismissed &&
    (backendStatus === "waking" || backendStatus === "unreachable") ? (
      <div
        role="status"
        className={`border-b px-4 py-2 text-label-md sm:px-6 ${
          backendStatus === "unreachable"
            ? "border-light-danger/25 bg-light-danger-soft text-light-on-danger-soft dark:border-dark-danger/35 dark:bg-dark-danger-soft dark:text-dark-on-danger-soft"
            : "border-light-amber/25 bg-light-amber-soft text-light-on-amber-soft dark:border-dark-amber/35 dark:bg-dark-amber-soft dark:text-dark-on-amber-soft"
        }`}
      >
        <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {backendStatus === "waking" ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-light-amber dark:text-dark-amber" />
            ) : (
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-light-danger dark:text-dark-danger" />
            )}
            <span className="truncate sm:whitespace-normal">
              {backendStatus === "waking"
                ? "Waking up JDPilot server (free-tier cold start can take ~30–50s on first load)..."
                : "JDPilot server is temporarily unreachable."}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {backendStatus === "unreachable" && (
              <button
                type="button"
                onClick={checkBackendHealth}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-light-danger/30 bg-light-surface px-2.5 py-1 text-label-sm font-medium text-light-on-danger-soft transition-colors duration-100 hover:bg-light-danger-soft dark:border-dark-danger/40 dark:bg-dark-surface dark:text-dark-on-danger-soft dark:hover:bg-dark-danger-soft"
              >
                <RefreshCw className="h-3 w-3" />
                Retry
              </button>
            )}
            <button
              type="button"
              onClick={() => setBannerDismissed(true)}
              className="cursor-pointer rounded p-1 opacity-75 transition-opacity duration-100 hover:opacity-100"
              aria-label="Dismiss banner"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    ) : null;

  return (
    <div className="flex min-h-screen overflow-x-hidden bg-light-canvas text-light-on-surface dark:bg-dark-canvas dark:text-dark-on-surface">
      {/* Desktop Collapsible Left Sidebar */}
      <aside
        aria-label="Sidebar navigation"
        className={`hidden shrink-0 flex-col border-r border-light-outline bg-light-surface transition-[width] duration-150 ease-out dark:border-dark-outline dark:bg-dark-surface md:sticky md:top-0 md:flex md:h-screen ${
          sidebarCollapsed ? "w-16" : "w-[220px]"
        }`}
      >
        {/* Brand + Collapse Toggle */}
        <div
          className={`flex h-16 shrink-0 items-center border-b border-light-outline px-3 dark:border-dark-outline ${
            sidebarCollapsed ? "justify-center" : "justify-between gap-2"
          }`}
        >
          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={() => setActiveTab("analytics")}
              className="flex min-w-0 cursor-pointer items-center gap-2 text-light-on-surface dark:text-dark-on-surface"
            >
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
                className="shrink-0 text-light-primary dark:text-dark-primary"
              >
                <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.75" />
                <circle
                  cx="12"
                  cy="12"
                  r="4.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeOpacity="0.6"
                />
                <circle cx="12" cy="12" r="1.5" fill="currentColor" />
                <path
                  d="M12 12L18.5 5.5"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                />
              </svg>
              <span className="truncate font-headline text-headline-md tracking-tight">
                JDLens
              </span>
              <span className="shrink-0 rounded-full border border-light-outline bg-light-surface-subtle px-2 py-0.5 font-mono text-[10px] font-medium text-light-on-surface-muted tabular-nums dark:border-dark-outline dark:bg-dark-surface-subtle dark:text-dark-on-surface-muted">
                {totalJds} JDs
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={toggleSidebarCollapsed}
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="cursor-pointer rounded-lg p-1.5 text-light-on-surface-muted transition-colors hover:bg-light-surface-subtle hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:bg-dark-surface-subtle dark:hover:text-dark-on-surface"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        {/* Primary Tabs */}
        <nav aria-label="Primary navigation" className="flex flex-1 flex-col gap-1 overflow-y-auto p-2">
          {BASE_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                aria-current={isActive ? "page" : undefined}
                title={sidebarCollapsed ? item.label : undefined}
                className={`relative flex cursor-pointer items-center rounded-lg px-2.5 py-2 font-label text-label-lg transition-colors duration-100 ease-out ${
                  sidebarCollapsed ? "justify-center" : "gap-2.5"
                } ${
                  isActive
                    ? "border border-light-primary/20 bg-light-primary-soft text-light-on-primary-soft dark:border-dark-primary/30 dark:bg-dark-primary-soft dark:text-dark-on-primary-soft"
                    : "border border-transparent text-light-on-surface-muted hover:bg-light-surface-subtle hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:bg-dark-surface-subtle dark:hover:text-dark-on-surface"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                {item.id === "learning-queue" && activeQueueCount > 0 && (
                  <span
                    className={`rounded-full bg-light-primary px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-light-on-primary tabular-nums dark:bg-dark-primary dark:text-dark-on-primary ${
                      sidebarCollapsed ? "absolute right-1 top-1" : "ml-auto"
                    }`}
                  >
                    {activeQueueCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Utility Rail */}
        <div className="flex shrink-0 flex-col gap-1 border-t border-light-outline p-2 dark:border-dark-outline">
          <button
            type="button"
            onClick={() => setAddJdOpen(true)}
            title={sidebarCollapsed ? "Add JD" : undefined}
            className={`flex cursor-pointer items-center rounded-lg bg-light-ink-navy px-2.5 py-2 font-label text-label-lg text-light-on-ink-navy transition-opacity hover:opacity-90 dark:bg-dark-ink-navy dark:text-dark-on-ink-navy ${
              sidebarCollapsed ? "justify-center" : "gap-2"
            }`}
          >
            <Plus className="h-4 w-4 shrink-0" />
            {!sidebarCollapsed && <span>Add JD</span>}
          </button>

          <button
            type="button"
            onClick={() => setCopyModalScope("combined")}
            title={sidebarCollapsed ? "Copy Skills" : undefined}
            className={`flex cursor-pointer items-center rounded-lg px-2.5 py-2 font-label text-label-md text-light-on-surface-muted transition-colors hover:bg-light-surface-subtle hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:bg-dark-surface-subtle dark:hover:text-dark-on-surface ${
              sidebarCollapsed ? "justify-center" : "gap-2"
            }`}
          >
            <ClipboardCopy className="h-4 w-4 shrink-0" />
            {!sidebarCollapsed && <span>Copy Skills</span>}
          </button>

          <button
            type="button"
            onClick={handleResetLocalData}
            title="Clear saved skills, stars, notes, queue, and custom JDs"
            className={`flex cursor-pointer items-center rounded-lg px-2.5 py-2 font-label text-label-md text-light-on-surface-muted transition-colors hover:bg-light-surface-subtle hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:bg-dark-surface-subtle dark:hover:text-dark-on-surface ${
              sidebarCollapsed ? "justify-center" : "gap-2"
            }`}
          >
            <RotateCcw className="h-4 w-4 shrink-0" />
            {!sidebarCollapsed && <span>Reset My Data</span>}
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle dark and light theme"
            aria-pressed={isDark}
            title={sidebarCollapsed ? (isDark ? "Light mode" : "Dark mode") : undefined}
            className={`flex cursor-pointer items-center rounded-lg px-2.5 py-2 font-label text-label-md text-light-on-surface-muted transition-colors hover:bg-light-surface-subtle hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:bg-dark-surface-subtle dark:hover:text-dark-on-surface ${
              sidebarCollapsed ? "justify-center" : "gap-2"
            }`}
          >
            {isDark ? (
              <Sun className="h-4 w-4 shrink-0 text-dark-amber" />
            ) : (
              <Moon className="h-4 w-4 shrink-0" />
            )}
            {!sidebarCollapsed && <span>{isDark ? "Light" : "Dark"}</span>}
          </button>

          {import.meta.env.VITE_ENABLE_ADMIN === "true" && (
            <button
              type="button"
              onClick={() => setActiveTab("admin")}
              title={sidebarCollapsed ? "Admin" : undefined}
              className={`relative flex cursor-pointer items-center rounded-lg px-2.5 py-2 font-label text-label-md transition-colors ${
                sidebarCollapsed ? "justify-center" : "gap-2"
              } ${
                activeTab === "admin"
                  ? "bg-light-primary-soft text-light-on-primary-soft dark:bg-dark-primary-soft dark:text-dark-on-primary-soft"
                  : "text-light-on-surface-muted hover:bg-light-surface-subtle hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:bg-dark-surface-subtle dark:hover:text-dark-on-surface"
              }`}
            >
              <ShieldCheck className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed && <span>Admin</span>}
              {pendingUserCount > 0 && (
                <span
                  className={`rounded-full bg-light-amber px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-white tabular-nums dark:bg-dark-amber dark:text-dark-canvas ${
                    sidebarCollapsed ? "absolute right-1 top-1" : "ml-auto"
                  }`}
                >
                  {pendingUserCount}
                </span>
              )}
            </button>
          )}
        </div>
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-50 flex bg-black/45 backdrop-blur-[1px] md:hidden"
          onClick={() => setMobileNavOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
        >
          <div
            className="flex h-full w-64 flex-col border-r border-light-outline bg-light-surface dark:border-dark-outline dark:bg-dark-surface"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex h-14 items-center justify-between border-b border-light-outline px-4 dark:border-dark-outline">
              <div className="flex items-center gap-2">
                <span className="font-headline text-headline-md tracking-tight">JDLens</span>
                <span className="rounded-full border border-light-outline bg-light-surface-subtle px-2 py-0.5 font-mono text-[10px] text-light-on-surface-muted tabular-nums dark:border-dark-outline dark:bg-dark-surface-subtle dark:text-dark-on-surface-muted">
                  {totalJds} JDs
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation drawer"
                className="cursor-pointer rounded-lg p-1 text-light-on-surface-muted hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:text-dark-on-surface"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex flex-1 flex-col gap-1 overflow-y-auto p-2">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 font-label text-label-lg transition-colors ${
                      isActive
                        ? "bg-light-primary-soft text-light-on-primary-soft dark:bg-dark-primary-soft dark:text-dark-on-primary-soft"
                        : "text-light-on-surface-muted hover:bg-light-surface-subtle hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:bg-dark-surface-subtle dark:hover:text-dark-on-surface"
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                    {item.id === "learning-queue" && activeQueueCount > 0 && (
                      <span className="ml-auto rounded-full bg-light-primary px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-light-on-primary tabular-nums dark:bg-dark-primary dark:text-dark-on-primary">
                        {activeQueueCount}
                      </span>
                    )}
                    {item.id === "admin" && pendingUserCount > 0 && (
                      <span className="ml-auto rounded-full bg-light-amber px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-white tabular-nums dark:bg-dark-amber dark:text-dark-canvas">
                        {pendingUserCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
            <div className="flex flex-col gap-1 border-t border-light-outline p-2 dark:border-dark-outline">
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  setAddJdOpen(true);
                }}
                className="flex cursor-pointer items-center gap-2 rounded-lg bg-light-ink-navy px-3 py-2 font-label text-label-lg text-light-on-ink-navy dark:bg-dark-ink-navy dark:text-dark-on-ink-navy"
              >
                <Plus className="h-4 w-4" />
                Add JD
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  setCopyModalScope("combined");
                }}
                className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 font-label text-label-md text-light-on-surface-muted hover:bg-light-surface-subtle hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:bg-dark-surface-subtle dark:hover:text-dark-on-surface"
              >
                <ClipboardCopy className="h-4 w-4" />
                Copy Skills
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  handleResetLocalData();
                }}
                className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 font-label text-label-md text-light-on-surface-muted hover:bg-light-surface-subtle hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:bg-dark-surface-subtle dark:hover:text-dark-on-surface"
              >
                <RotateCcw className="h-4 w-4" />
                Reset My Data
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 font-label text-label-md text-light-on-surface-muted hover:bg-light-surface-subtle hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:bg-dark-surface-subtle dark:hover:text-dark-on-surface"
              >
                {isDark ? <Sun className="h-4 w-4 text-dark-amber" /> : <Moon className="h-4 w-4" />}
                {isDark ? "Light" : "Dark"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {coldStartBanner}

        {/* Mobile Top Header */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-light-outline bg-light-surface px-4 dark:border-dark-outline dark:bg-dark-surface md:hidden">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="cursor-pointer rounded-lg p-1.5 text-light-on-surface-muted hover:bg-light-surface-subtle dark:text-dark-on-surface-muted dark:hover:bg-dark-surface-subtle"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="font-headline text-headline-md tracking-tight">JDLens</span>
            <span className="rounded-full border border-light-outline bg-light-surface-subtle px-2 py-0.5 font-mono text-[10px] text-light-on-surface-muted tabular-nums dark:border-dark-outline dark:bg-dark-surface-subtle dark:text-dark-on-surface-muted">
              {totalJds} JDs
            </span>
          </div>
          {analyticsSnapshot && (
            <span className="rounded-full bg-light-emerald-soft px-2.5 py-0.5 font-mono text-[10px] text-light-on-emerald-soft tabular-nums dark:bg-dark-emerald-soft dark:text-dark-on-emerald-soft">
              {readinessPct ?? 0}% ready
            </span>
          )}
        </header>

        <main className="mx-auto w-full max-w-[1360px] flex-1 px-4 py-6 sm:px-6">
          {activeTab === "analytics" && (
            <AnalyticsTab
              key="guest"
              refreshKey={refreshKey}
              initialData={analyticsSnapshot}
              knownSkills={knownSkills}
              queuedSkillSet={queuedSkillSet}
              onQueueSkill={handleAddToQueue}
              onExploreSkill={handleExploreSkill}
              onAnalyticsLoaded={handleAnalyticsLoaded}
              onEditSkills={() => setActiveTab("matcher")}
            />
          )}
          {activeTab === "explorer" && (
            <ExplorerTab
              key="guest"
              refreshKey={refreshKey}
              initialFilter={explorerInitialFilter}
              initialFilterTrigger={explorerFilterTrigger}
              initialTarget={explorerTarget}
              initialTargetTrigger={explorerTargetTrigger}
              profileCounts={profileCounts}
              availableSkills={availableSkills}
              onCheckResumeMatch={handleCheckResumeMatch}
              onOpenAddJd={() => setAddJdOpen(true)}
            />
          )}
          {activeTab === "matcher" && (
            <MatcherTab
              key="guest"
              userId="guest"
              refreshKey={refreshKey}
              initialTarget={matcherTarget}
              initialTargetTrigger={matcherTargetTrigger}
              knownSkills={knownSkills}
              profileCounts={profileCounts}
              availableSkills={availableSkills}
              queuedSkillSet={queuedSkillSet}
              onQueueSkill={handleAddToQueue}
              onKnownSkillsUpdated={handleKnownSkillsUpdated}
              onOpenCopySkills={setCopyModalScope}
            />
          )}
          {activeTab === "learning-queue" && (
            <LearningQueueTab
              items={learningQueue}
              loading={learningQueueLoading}
              knownSkills={knownSkills}
              availableSkills={availableSkills}
              onAddItem={handleAddToQueue}
              onUpdateItem={handleUpdateQueueItem}
              onDeleteItem={handleDeleteQueueItem}
              onPromoteItem={handlePromoteQueueItem}
              onReorderItems={handleReorderQueue}
              onOpenCopySkills={setCopyModalScope}
            />
          )}
          <div key="rag-guest" className={activeTab === "rag-chat" ? "" : "hidden"}>
            <RagChatTab
              profileCounts={profileCounts}
              onOpenProforma={handleOpenProforma}
            />
          </div>
          {import.meta.env.VITE_ENABLE_ADMIN === "true" && activeTab === "admin" && (
            <AdminTab onPendingCountChange={setPendingUserCount} />
          )}
        </main>
      </div>

      <AddJdModal
        isOpen={addJdOpen}
        onClose={() => setAddJdOpen(false)}
        onJdAdded={handleDataChanged}
        onExploreSkill={handleExploreSkill}
      />

      <CopySkillsModal
        isOpen={Boolean(copyModalScope)}
        onClose={() => setCopyModalScope(null)}
        initialScope={copyModalScope || "combined"}
        learningQueueItems={learningQueue}
        knownSkills={knownSkills}
      />
    </div>
  );
}
