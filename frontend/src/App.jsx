import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bot,
  Compass,
  FileCheck2,
  Loader2,
  Plus,
  Radar,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Target,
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

  const coldStartBanner =
    !bannerDismissed &&
    (backendStatus === "waking" || backendStatus === "unreachable") ? (
      <div
        role="status"
        className={`border-b px-4 py-2 text-xs ${
          backendStatus === "unreachable"
            ? "border-rose-500/35 bg-rose-500/10 text-rose-200"
            : "border-amber-500/35 bg-amber-500/10 text-amber-200"
        }`}
      >
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {backendStatus === "waking" ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-400" />
            ) : (
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-rose-400" />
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
                className="inline-flex items-center gap-1 rounded-md border border-rose-400/40 bg-rose-500/20 px-2.5 py-1 text-[11px] font-semibold text-rose-100 transition hover:bg-rose-500/30"
              >
                <RefreshCw className="h-3 w-3" />
                Retry
              </button>
            )}
            <button
              type="button"
              onClick={() => setBannerDismissed(true)}
              className="rounded p-1 opacity-75 transition hover:bg-zinc-800 hover:opacity-100"
              aria-label="Dismiss banner"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    ) : null;

  return (
    <div className="min-h-screen overflow-x-hidden bg-zinc-950 text-zinc-100">
      {coldStartBanner}
      <header className="sticky top-0 z-30 border-b border-zinc-800 bg-zinc-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 sm:px-6 md:flex-nowrap">
          <div className="flex shrink-0 items-center gap-2.5 py-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
              <Radar className="h-4 w-4" />
            </div>
            <span className="text-base font-bold tracking-tight text-zinc-100">
              JDLens
            </span>
            <span className="hidden rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 text-[10px] font-medium text-cyan-300 lg:inline-flex">
              Public Demo • Powered by {analyticsSnapshot?.total_proformas ?? 121} curated multi-field JDs
            </span>
          </div>

          <nav
            aria-label="Primary navigation"
            className="order-3 flex w-full items-center gap-1 overflow-x-auto border-t border-zinc-800/70 md:order-2 md:w-auto md:border-t-0"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-xs font-medium transition ${
                    isActive
                      ? "border-cyan-400 text-zinc-100"
                      : "border-transparent text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 ${
                      isActive ? "text-cyan-400" : "text-zinc-500"
                    }`}
                  />
                  <span>{item.label}</span>
                  {item.id === "admin" && pendingUserCount > 0 && (
                    <span className="rounded-full bg-amber-400 px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none text-zinc-950 tabular-nums">
                      {pendingUserCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="order-2 flex shrink-0 items-center gap-2 py-2 md:order-3 md:py-0">
            <button
              type="button"
              onClick={() => setAddJdOpen(true)}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-2.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add JD</span>
            </button>

            {analyticsSnapshot && (
              <div className="hidden items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900/90 px-3 py-1 text-[11px] xl:inline-flex">
                <span className="font-mono text-zinc-400 tabular-nums">
                  {analyticsSnapshot.total_proformas ?? 0} JDs
                </span>
                <span className="text-zinc-700">·</span>
                <span className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-400 tabular-nums">
                  <Target className="h-3 w-3" />
                  {readinessPct ?? 0}% ready
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={handleResetLocalData}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-amber-500/40 hover:text-amber-300"
              title="Clear saved skills, stars, notes, and custom JDs from browser storage"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Reset My Data</span>
            </button>
          </div>
        </div>
      </header>

      <div className="border-b border-zinc-800/70 bg-zinc-900/50 px-4 py-1.5 text-center text-[11px] text-cyan-300 lg:hidden">
        Public Demo • Powered by {analyticsSnapshot?.total_proformas ?? 121} curated multi-field JDs
      </div>

      <main className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6">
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
