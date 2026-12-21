import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bot,
  Compass,
  FileCheck2,
  Loader2,
  Moon,
  Plus,
  Radar,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import { api } from "./api";
import {
  clearAllGuestData,
  getGuestSkills,
  setGuestSkills,
} from "./guestStorage";
import AnalyticsTab from "./components/AnalyticsTab";
import ExplorerTab from "./components/ExplorerTab";
import MatcherTab from "./components/MatcherTab";
import AddJdModal from "./components/AddJdModal";
import RagChatTab from "./components/RagChatTab";
import AdminTab from "./components/AdminTab";

const BASE_NAV_ITEMS = [
  { id: "analytics", label: "Market Overview", icon: Radar },
  { id: "explorer", label: "JD Explorer", icon: Compass },
  { id: "matcher", label: "Skill Matcher", icon: FileCheck2 },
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

  const [pendingUserCount, setPendingUserCount] = useState(0);
  const [backendStatus, setBackendStatus] = useState("checking"); // checking | ready | waking | unreachable
  const [bannerDismissed, setBannerDismissed] = useState(false);

  const [activeTab, setActiveTab] = useState("analytics");
  const [addJdOpen, setAddJdOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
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
    <div className="min-h-screen overflow-x-hidden bg-light-canvas text-light-on-surface dark:bg-dark-canvas dark:text-dark-on-surface">
      {coldStartBanner}
      <header className="sticky top-0 z-30 border-b border-light-outline bg-light-surface dark:border-dark-outline dark:bg-dark-surface">
        <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-x-4 px-4 sm:px-6 md:h-16 md:flex-nowrap">
          {/* Left: Brand & Demo Pill */}
          <div className="flex shrink-0 items-center gap-3 py-3 md:py-0">
            <button
              type="button"
              onClick={() => setActiveTab("analytics")}
              className="flex cursor-pointer items-center gap-2 text-light-on-surface dark:text-dark-on-surface"
            >
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
                className="text-light-primary dark:text-dark-primary"
              >
                <circle
                  cx="12"
                  cy="12"
                  r="9"
                  stroke="currentColor"
                  strokeWidth="1.75"
                />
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
              <span className="font-headline text-headline-md tracking-tight text-light-on-surface dark:text-dark-on-surface">
                JDLens
              </span>
            </button>
            <span className="hidden items-center whitespace-nowrap rounded-full border border-light-outline bg-light-surface-subtle px-3 py-1 font-label text-label-sm text-light-on-surface-muted dark:border-dark-outline dark:bg-dark-surface-subtle dark:text-dark-on-surface-muted xl:inline-flex">
              Public Demo · {totalJds} curated multi-field JDs
            </span>
          </div>

          {/* Center: Horizontal Tabs */}
          <nav
            aria-label="Primary navigation"
            className="order-3 flex w-full items-center gap-5 overflow-x-auto border-t border-light-outline dark:border-dark-outline md:order-2 md:h-full md:w-auto md:gap-6 md:border-t-0"
          >
            {navItems.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  aria-current={isActive ? "page" : undefined}
                  className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap border-b-2 py-3 font-label text-label-lg transition-colors duration-100 ease-out md:h-full md:py-0 ${
                    isActive
                      ? "border-light-primary text-light-on-surface dark:border-dark-primary dark:text-dark-on-surface"
                      : "border-transparent text-light-on-surface-muted hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:text-dark-on-surface"
                  }`}
                >
                  <span>{item.label}</span>
                  {item.id === "admin" && pendingUserCount > 0 && (
                    <span className="rounded-full bg-light-amber px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-white tabular-nums dark:bg-dark-amber dark:text-dark-canvas">
                      {pendingUserCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right: Global Actions & Status */}
          <div className="order-2 flex shrink-0 items-center gap-2 py-2.5 md:order-3 md:py-0">
            <button
              type="button"
              onClick={() => setAddJdOpen(true)}
              className="inline-flex cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-lg bg-light-ink-navy px-3 py-2 font-label text-label-lg text-light-on-ink-navy transition-opacity duration-100 ease-out hover:opacity-90 dark:bg-dark-ink-navy dark:text-dark-on-ink-navy"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add JD</span>
            </button>

            {analyticsSnapshot && (
              <span className="hidden items-center whitespace-nowrap rounded-full bg-light-emerald-soft px-3 py-1 font-mono text-mono-sm text-light-on-emerald-soft tabular-nums dark:bg-dark-emerald-soft dark:text-dark-on-emerald-soft lg:inline-flex">
                {analyticsSnapshot.total_proformas ?? 0} JDs · {readinessPct ?? 0}% ready
              </span>
            )}

            <button
              type="button"
              onClick={handleResetLocalData}
              className="inline-flex cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-2 font-label text-label-md text-light-on-surface-muted transition-colors duration-100 ease-out hover:bg-light-surface-subtle hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:bg-dark-surface-subtle dark:hover:text-dark-on-surface"
              title="Clear saved skills, stars, notes, and custom JDs from browser storage"
            >
              <RotateCcw className="h-3.5 w-3.5 sm:hidden" />
              <span className="hidden sm:inline">Reset My Data</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle dark and light theme"
              aria-pressed={isDark}
              className="inline-flex cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-light-outline bg-light-surface-subtle px-2.5 py-2 font-label text-label-md text-light-on-surface transition-colors duration-100 ease-out hover:border-light-outline-strong dark:border-dark-outline dark:bg-dark-surface-subtle dark:text-dark-on-surface dark:hover:border-dark-outline-strong"
            >
              {isDark ? (
                <Sun className="h-4 w-4 text-dark-amber" />
              ) : (
                <Moon className="h-4 w-4 text-light-on-surface-muted" />
              )}
              <span className="hidden 2xl:inline">
                {isDark ? "Light" : "Dark"}
              </span>
            </button>
          </div>
        </div>
      </header>

      <div className="border-b border-light-outline bg-light-surface-subtle px-4 py-1.5 text-center font-label text-label-sm text-light-on-surface-muted dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface-muted xl:hidden">
        Public Demo · {totalJds} curated multi-field JDs
      </div>

      <main className="mx-auto w-full max-w-[1360px] px-4 py-6 sm:px-6">
        {activeTab === "analytics" && (
          <AnalyticsTab
            key="guest"
            refreshKey={refreshKey}
            initialData={analyticsSnapshot}
            knownSkills={knownSkills}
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
            onKnownSkillsUpdated={handleKnownSkillsUpdated}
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

      <AddJdModal
        isOpen={addJdOpen}
        onClose={() => setAddJdOpen(false)}
        onJdAdded={handleDataChanged}
        onExploreSkill={handleExploreSkill}
      />
    </div>
  );
}
