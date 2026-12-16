import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  ExternalLink,
  FileText,
  HardDrive,
  Loader2,
  MapPin,
  PlusCircle,
  Search,
  Star,
  X,
} from "lucide-react";
import { api } from "../api";
import {
  getGuestCustomJdById,
  getGuestCustomJds,
  getGuestNote,
  getGuestStars,
  setGuestNote,
  toggleGuestStar,
} from "../guestStorage";
import ProfileFilterBar, { getProfileBadgeStyle } from "./ProfileFilterBar";

const PAGE_SIZE = 40;

const STATUS_OPTIONS = [
  {
    value: "unreviewed",
    label: "Unreviewed",
    style: "border-zinc-700 bg-zinc-800/80 text-zinc-300",
  },
  {
    value: "interested",
    label: "Interested",
    style: "border-teal-500/40 bg-teal-500/15 text-teal-300",
  },
  {
    value: "prep",
    label: "Prep",
    style: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  },
  {
    value: "applied",
    label: "Applied",
    style: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
  },
];

function getStatusMeta(status) {
  return STATUS_OPTIONS.find((s) => s.value === status) || STATUS_OPTIONS[0];
}

function getItemKey(item) {
  return `${item.source || "ras"}::${item.id}`;
}

function extractInitialSkills(initialFilter) {
  if (!initialFilter) return [];
  if (Array.isArray(initialFilter.skills) && initialFilter.skills.length > 0) {
    return Array.from(new Set(initialFilter.skills.filter(Boolean)));
  }
  if (initialFilter.skill) {
    return [initialFilter.skill];
  }
  return [];
}

function getTargetKey(target) {
  if (!target || target.id == null) return "";
  return `${target.source || "ras"}::${target.id}`;
}

export default function ExplorerTab({
  refreshKey,
  initialFilter = null,
  initialFilterTrigger = 0,
  initialTarget = null,
  initialTargetTrigger = 0,
  profileCounts = [],
  availableSkills = [],
  onCheckResumeMatch,
  onOpenAddJd,
}) {
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [profile, setProfile] = useState(
    () => (initialFilterTrigger > 0 && initialFilter?.profile) || "All"
  );
  const [subProfile, setSubProfile] = useState(
    () => (initialFilterTrigger > 0 && initialFilter?.subProfile) || "All"
  );
  const [skillsFilter, setSkillsFilter] = useState(() =>
    initialFilterTrigger > 0 ? extractInitialSkills(initialFilter) : []
  );
  const [statusFilter, setStatusFilter] = useState("");
  const [starredOnly, setStarredOnly] = useState(false);

  const [items, setItems] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [listLoading, setListLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState("");

  const [selectedKey, setSelectedKey] = useState(() =>
    initialTargetTrigger > 0 ? getTargetKey(initialTarget) : ""
  );
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [showDetails, setShowDetails] = useState(false);
  const [activeDocTab, setActiveDocTab] = useState("portal");

  const [notesDraft, setNotesDraft] = useState("");
  const [notesSaveState, setNotesSaveState] = useState("idle");
  const [updatingTracking, setUpdatingTracking] = useState(false);

  const lastSavedNotesRef = useRef("");
  const activeItemRef = useRef(null);
  const notesTimerRef = useRef(null);
  const pinnedTargetKeyRef = useRef(
    initialTargetTrigger > 0 ? getTargetKey(initialTarget) : ""
  );

  // Sync cross-tab jumps from Skill Radar
  useEffect(() => {
    if (initialFilterTrigger > 0 && initialFilter) {
      setSkillsFilter(extractInitialSkills(initialFilter));
      setProfile(initialFilter.profile || "All");
      setSubProfile(initialFilter.subProfile || "All");
    }
  }, [initialFilter, initialFilterTrigger]);

  // Sync cross-tab citation jumps from RAG Chat
  useEffect(() => {
    if (initialTargetTrigger > 0 && initialTarget?.id != null) {
      const nextKey = getTargetKey(initialTarget);
      pinnedTargetKeyRef.current = nextKey;
      setSelectedKey(nextKey);
    }
  }, [initialTarget, initialTargetTrigger]);

  // Debounce search bar by 300ms
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const skillsParam = useMemo(
    () => (skillsFilter.length > 0 ? skillsFilter.join(",") : ""),
    [skillsFilter]
  );

  // Fetch initial page whenever filters change
  useEffect(() => {
    let cancelled = false;
    const loadFirstPage = async () => {
      setListLoading(true);
      setListError("");
      try {
        const res = await api.listProformas({
          q: debouncedSearch,
          profile,
          sub_profile: subProfile,
          skills: skillsParam,
          status: "",
          starred_only: false,
          limit: starredOnly ? 200 : PAGE_SIZE,
          offset: 0,
        });
        if (cancelled) return;

        const starSet = new Set(getGuestStars());
        let rows = (res?.items || []).map((it) => ({
          ...it,
          is_starred: it.source === "ras" ? starSet.has(Number(it.id)) : false,
          has_notes: it.source === "ras" ? Boolean(getGuestNote(it.id).trim()) : false,
        }));

        // Prepend locally saved custom JDs matching current filters
        const qLow = debouncedSearch.trim().toLowerCase();
        const customRows = getGuestCustomJds()
          .filter((cj) => {
            if (profile !== "All" && cj.profile_category !== profile) return false;
            if (subProfile !== "All" && cj.sub_profile !== subProfile) return false;
            if (skillsFilter.length > 0) {
              const cjSet = new Set((cj.skills || []).map((s) => s.toLowerCase()));
              if (!skillsFilter.every((sk) => cjSet.has(sk.toLowerCase()))) return false;
            }
            if (qLow) {
              const hay = `${cj.company_name} ${cj.role} ${cj.clean_text}`.toLowerCase();
              if (!hay.includes(qLow)) return false;
            }
            return true;
          })
          .map((cj) => ({
            ...cj,
            source: "custom",
            is_starred: false,
            has_notes: false,
          }));

        rows = [...customRows, ...rows];
        if (starredOnly) {
          rows = rows.filter((it) => it.is_starred);
        }

        setItems(rows);
        setTotalCount(
          starredOnly
            ? rows.length
            : (res?.total_count ?? rows.length) + customRows.length
        );
        setHasMore(starredOnly ? false : Boolean(res?.has_more));

        setSelectedKey((prev) => {
          const pinned = pinnedTargetKeyRef.current;
          if (pinned) {
            pinnedTargetKeyRef.current = "";
            return pinned;
          }
          if (prev && rows.some((r) => getItemKey(r) === prev)) return prev;
          return rows.length > 0 ? getItemKey(rows[0]) : "";
        });
      } catch (err) {
        if (!cancelled) {
          setListError(err.message || "Failed to load proformas.");
        }
      } finally {
        if (!cancelled) setListLoading(false);
      }
    };
    loadFirstPage();
    return () => {
      cancelled = true;
    };
  }, [
    debouncedSearch,
    profile,
    subProfile,
    skillsParam,
    statusFilter,
    starredOnly,
    refreshKey,
  ]);

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    setListError("");
    try {
      const res = await api.listProformas({
        q: debouncedSearch,
        profile,
        sub_profile: subProfile,
        skills: skillsParam,
        status: "",
        starred_only: false,
        limit: PAGE_SIZE,
        offset: items.length,
      });
      const starSet = new Set(getGuestStars());
      const newRows = (res?.items || []).map((it) => ({
        ...it,
        is_starred: it.source === "ras" ? starSet.has(Number(it.id)) : false,
        has_notes: it.source === "ras" ? Boolean(getGuestNote(it.id).trim()) : false,
      }));
      setItems((prev) => [...prev, ...newRows]);
      setTotalCount(res?.total_count ?? items.length + newRows.length);
      setHasMore(Boolean(res?.has_more));
    } catch (err) {
      setListError(err.message || "Failed to load more proformas.");
    } finally {
      setLoadingMore(false);
    }
  };

  const selectedListItem = useMemo(
    () => items.find((it) => getItemKey(it) === selectedKey) || null,
    [items, selectedKey]
  );

  // Fetch full detail when selected card changes (works even if cited item is not on page 1)
  useEffect(() => {
    if (!selectedKey) {
      setDetail(null);
      setShowDetails(false);
      setNotesDraft("");
      lastSavedNotesRef.current = "";
      activeItemRef.current = null;
      return;
    }

    const sepIdx = selectedKey.indexOf("::");
    const source = sepIdx > 0 ? selectedKey.slice(0, sepIdx) : "ras";
    const id = Number(sepIdx > 0 ? selectedKey.slice(sepIdx + 2) : selectedKey);
    if (!Number.isFinite(id)) return;

    let cancelled = false;

    const loadDetail = async () => {
      setDetail(null);
      setShowDetails(false);
      setDetailLoading(true);
      setDetailError("");
      setActiveDocTab("portal");
      try {
        if (source === "custom") {
          const customItem = getGuestCustomJdById(id);
          if (!customItem) throw new Error("Custom JD not found in browser storage.");
          if (cancelled) return;
          setDetail(customItem);
          setNotesDraft("");
          lastSavedNotesRef.current = "";
          activeItemRef.current = customItem;
          setNotesSaveState("idle");
          return;
        }
        const res = await api.getDetail(source, id);
        if (cancelled) return;
        const localStarred = getGuestStars().includes(Number(id));
        const localNotes = getGuestNote(id);
        const hydrated = {
          ...res,
          is_starred: localStarred,
          notes: localNotes,
        };
        setDetail(hydrated);
        setNotesDraft(localNotes);
        lastSavedNotesRef.current = localNotes;
        activeItemRef.current = hydrated;
        setNotesSaveState("idle");
      } catch (err) {
        if (!cancelled) {
          setDetailError(err.message || "Failed to fetch proforma details.");
          setDetail(selectedListItem || null);
          setNotesDraft("");
          lastSavedNotesRef.current = "";
          activeItemRef.current = selectedListItem || null;
        }
      } finally {
        if (!cancelled) setDetailLoading(false);
      }
    };

    loadDetail();
    return () => {
      cancelled = true;
    };
  }, [selectedKey]);

  const persistTracking = async (targetItem, overrides) => {
    if (!targetItem || targetItem.source === "custom") return;
    const payload = {
      status: overrides.status ?? targetItem.status ?? "unreviewed",
      is_starred: overrides.is_starred ?? Boolean(targetItem.is_starred),
      notes: overrides.notes ?? targetItem.notes ?? lastSavedNotesRef.current ?? "",
    };
    await api.updateTracking(targetItem.id, payload);
  };

  const saveNotesNow = (targetItem, textToSave) => {
    if (
      !targetItem ||
      targetItem.source === "custom" ||
      textToSave === lastSavedNotesRef.current
    ) {
      return;
    }
    setNotesSaveState("saving");
    setGuestNote(targetItem.id, textToSave);
    lastSavedNotesRef.current = textToSave;
    setNotesSaveState("saved");
    setDetail((prev) =>
      prev && prev.id === targetItem.id ? { ...prev, notes: textToSave } : prev
    );
    setItems((prev) =>
      prev.map((it) =>
        it.source === "ras" && it.id === targetItem.id
          ? { ...it, has_notes: Boolean(textToSave.trim()) }
          : it
      )
    );
  };

  // Debounced auto-save for notes
  useEffect(() => {
    const targetItem = activeItemRef.current;
    if (!targetItem || targetItem.source === "custom") return;
    if (notesDraft === lastSavedNotesRef.current) return;

    if (notesTimerRef.current) clearTimeout(notesTimerRef.current);
    notesTimerRef.current = setTimeout(() => {
      saveNotesNow(targetItem, notesDraft);
    }, 600);

    return () => {
      if (notesTimerRef.current) clearTimeout(notesTimerRef.current);
    };
  }, [notesDraft]);

  const handleSelectCard = (item) => {
    pinnedTargetKeyRef.current = "";
    const nextKey = getItemKey(item);
    if (nextKey === selectedKey) return;
    if (
      activeItemRef.current &&
      activeItemRef.current.source !== "custom" &&
      notesDraft !== lastSavedNotesRef.current
    ) {
      if (notesTimerRef.current) clearTimeout(notesTimerRef.current);
      saveNotesNow(activeItemRef.current, notesDraft);
    }
    setSelectedKey(nextKey);
  };

  const handleToggleStar = (targetItem) => {
    const item = targetItem || detail || selectedListItem;
    if (!item || item.source === "custom") return;
    const nextStarred = !Boolean(item.is_starred);

    toggleGuestStar(item.id, nextStarred);
    setItems((prev) =>
      prev.map((it) =>
        it.source === "ras" && it.id === item.id
          ? { ...it, is_starred: nextStarred }
          : it
      )
    );
    if (detail && detail.source === "ras" && detail.id === item.id) {
      setDetail((prev) => ({ ...prev, is_starred: nextStarred }));
    }
  };

  const handleStatusChange = async (newStatus) => {
    const current = detail || selectedListItem;
    if (!current || current.source === "custom") return;
    const prevStatus = current.status || "unreviewed";
    const currentNotes = notesDraft;

    setUpdatingTracking(true);
    setItems((prev) =>
      prev.map((it) =>
        it.source === "ras" && it.id === current.id
          ? { ...it, status: newStatus }
          : it
      )
    );
    setDetail((prev) => (prev ? { ...prev, status: newStatus } : prev));

    try {
      await persistTracking(current, { status: newStatus, notes: currentNotes });
    } catch {
      setItems((prev) =>
        prev.map((it) =>
          it.source === "ras" && it.id === current.id
            ? { ...it, status: prevStatus }
            : it
        )
      );
      setDetail((prev) => (prev ? { ...prev, status: prevStatus } : prev));
    } finally {
      setUpdatingTracking(false);
    }
  };

  const allSkillOptions = useMemo(() => {
    const set = new Set(availableSkills);
    items.forEach((it) => {
      if (Array.isArray(it.skills)) it.skills.forEach((s) => set.add(s));
    });
    skillsFilter.forEach((sk) => set.add(sk));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [availableSkills, items, skillsFilter]);

  const toggleSkillFilter = (sk) => {
    setSkillsFilter((prev) =>
      prev.includes(sk) ? prev.filter((item) => item !== sk) : [...prev, sk]
    );
  };

  const hasActiveFilters =
    Boolean(debouncedSearch) ||
    profile !== "All" ||
    subProfile !== "All" ||
    skillsFilter.length > 0 ||
    Boolean(statusFilter) ||
    starredOnly;

  const clearAllFilters = () => {
    setSearchInput("");
    setDebouncedSearch("");
    setProfile("All");
    setSubProfile("All");
    setSkillsFilter([]);
    setStatusFilter("");
    setStarredOnly(false);
  };

  const activeData = detail || selectedListItem;
  const activeSkills = Array.isArray(activeData?.skills) ? activeData.skills : [];
  const portalText = activeData?.clean_text || "";
  const driveText = activeData?.drive_jd_text || "";
  const driveUrls = Array.isArray(activeData?.drive_urls)
    ? activeData.drive_urls
    : [];
  const isCustomActive = activeData?.source === "custom";

  return (
    <div className="flex h-full flex-col gap-4">
      {/* Top Filter Bar */}
      <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/90 p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[230px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search company, role, tech stack (e.g. C++, System Design, RAG)..."
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 py-2 pl-9 pr-8 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-cyan-400"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <select
            aria-label="Filter by skill"
            value=""
            onChange={(e) => {
              const val = e.target.value;
              if (val && !skillsFilter.includes(val)) {
                setSkillsFilter((prev) => [...prev, val]);
              }
            }}
            className="max-w-[200px] rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 outline-none focus:border-cyan-400"
          >
            <option value="">
              {skillsFilter.length > 0 ? "+ Add Skill Filter..." : "Filter by Skill..."}
            </option>
            {allSkillOptions
              .filter((sk) => !skillsFilter.includes(sk))
              .map((sk) => (
                <option key={sk} value={sk}>
                  {sk}
                </option>
              ))}
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 outline-none focus:border-cyan-400"
          >
            <option value="">All Statuses</option>
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setStarredOnly((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition ${
              starredOnly
                ? "border-amber-400/60 bg-amber-500/15 text-amber-300"
                : "border-zinc-700 bg-zinc-950 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200"
            }`}
          >
            <Star className={`h-3.5 w-3.5 ${starredOnly ? "fill-amber-400" : ""}`} />
            Starred
          </button>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearAllFilters}
              className="text-xs text-zinc-400 underline-offset-2 hover:text-zinc-100 hover:underline"
            >
              Reset
            </button>
          )}

          <span className="ml-auto font-mono text-xs text-zinc-400 tabular-nums">
            {listLoading
              ? "Loading..."
              : `Showing ${items.length} of ${totalCount}`}
          </span>

          {onOpenAddJd && (
            <button
              type="button"
              onClick={onOpenAddJd}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
            >
              <PlusCircle className="h-3.5 w-3.5" />
              Add JD
            </button>
          )}
        </div>

        {/* Active Multi-Skill Filter Chips */}
        {skillsFilter.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-zinc-800/80 pt-2.5">
            <span className="text-[11px] font-medium text-zinc-400">
              {skillsFilter.length > 1 ? "Matching all skills:" : "Skill filter:"}
            </span>
            {skillsFilter.map((sk) => (
              <span
                key={sk}
                className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300"
              >
                {sk}
                <button
                  type="button"
                  onClick={() => toggleSkillFilter(sk)}
                  className="rounded-full p-0.5 text-emerald-300/80 hover:bg-emerald-500/25 hover:text-emerald-100"
                  aria-label={`Remove ${sk} filter`}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            {skillsFilter.length > 1 && (
              <button
                type="button"
                onClick={() => setSkillsFilter([])}
                className="ml-1 text-[11px] text-zinc-400 hover:text-zinc-200"
              >
                Clear skills
              </button>
            )}
          </div>
        )}

        {/* Profile + Sub-Profile Pills */}
        <div className="border-t border-zinc-800/80 pt-3">
          <ProfileFilterBar
            profile={profile}
            subProfile={subProfile}
            profileCounts={profileCounts}
            onProfileChange={setProfile}
            onSubProfileChange={setSubProfile}
            compact
          />
        </div>
      </div>

      {listError && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{listError}</span>
        </div>
      )}

      {/* Split-Screen Content */}
      <div className="grid min-h-[560px] flex-1 grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Compact Left List */}
        <div className="flex max-h-[calc(100vh-245px)] flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/90 lg:col-span-5">
          <div className="flex-1 space-y-2 overflow-y-auto p-3">
            {listLoading && items.length === 0 ? (
              <div className="flex h-64 flex-col items-center justify-center gap-2 text-zinc-400">
                <Loader2 className="h-5 w-5 animate-spin text-teal-400" />
                <span className="text-xs">Loading proformas...</span>
              </div>
            ) : items.length === 0 ? (
              <div className="flex h-64 flex-col items-center justify-center gap-2 px-4 text-center text-zinc-400">
                <Compass className="h-6 w-6 text-zinc-600" />
                <p className="text-sm font-medium text-zinc-200">
                  No matching proformas
                </p>
                <p className="text-xs text-zinc-400">
                  Try resetting your search or profile filters.
                </p>
              </div>
            ) : (
              <>
                {items.map((item) => {
                  const key = getItemKey(item);
                  const isSelected = key === selectedKey;
                  const skills = Array.isArray(item.skills) ? item.skills : [];
                  const statusMeta = getStatusMeta(item.status || "unreviewed");
                  const isCustom = item.source === "custom";

                  return (
                    <div
                      key={key}
                      onClick={() => handleSelectCard(item)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          handleSelectCard(item);
                        }
                      }}
                      className={`cursor-pointer rounded-xl border p-3 transition ${
                        isSelected
                          ? "border-cyan-400/70 bg-zinc-900 ring-1 ring-cyan-400/20"
                          : "border-zinc-800 bg-zinc-950/60 hover:border-zinc-700 hover:bg-zinc-900"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold text-zinc-100">
                              {item.company_name || "Unknown Company"}
                            </span>
                            {isCustom && (
                              <span className="shrink-0 rounded border border-teal-500/35 bg-teal-500/12 px-1.5 py-0.5 text-[10px] font-medium text-teal-300">
                                Off-Campus
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 truncate text-xs text-zinc-300">
                            {item.role || "Role"}
                          </p>
                        </div>

                        {!isCustom && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleStar(item);
                            }}
                            className="rounded p-1 text-zinc-500 transition hover:bg-zinc-800 hover:text-amber-400"
                            aria-label={item.is_starred ? "Unstar role" : "Star role"}
                          >
                            <Star
                              className={`h-4 w-4 ${
                                item.is_starred
                                  ? "fill-amber-400 text-amber-400"
                                  : "text-zinc-600"
                              }`}
                            />
                          </button>
                        )}
                      </div>

                      {/* Profile + Status + Drive Badge */}
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${getProfileBadgeStyle(
                            item.profile_category
                          )}`}
                        >
                          {item.profile_category || "Other"}
                        </span>

                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${statusMeta.style}`}
                        >
                          {statusMeta.label}
                        </span>

                        {item.has_drive_jd && (
                          <span className="inline-flex items-center gap-1 rounded border border-orange-500/35 bg-orange-500/12 px-1.5 py-0.5 text-[10px] font-medium text-orange-300">
                            <HardDrive className="h-2.5 w-2.5" />
                            Drive JD
                          </span>
                        )}
                      </div>

                      {/* Compact Skills: at most 3 pills + "+N" */}
                      {skills.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {skills.slice(0, 3).map((sk) => (
                            <span
                              key={sk}
                              className={`rounded px-1.5 py-0.5 text-[10px] ${
                                skillsFilter.includes(sk)
                                  ? "border border-emerald-400/50 bg-emerald-500/20 font-medium text-emerald-300"
                                  : "bg-zinc-800/90 text-zinc-300"
                              }`}
                            >
                              {sk}
                            </span>
                          ))}
                          {skills.length > 3 && (
                            <span className="rounded bg-zinc-800/60 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                              +{skills.length - 3}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                {hasMore && (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={handleLoadMore}
                      disabled={loadingMore}
                      className="flex w-full items-center justify-center gap-2 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-800 disabled:opacity-50"
                    >
                      {loadingMore && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Load More (showing {items.length} of {totalCount})
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Right Detail Pane */}
        <div className="flex max-h-[calc(100vh-245px)] flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/90 lg:col-span-7">
          {!activeData ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-zinc-400">
              <Building2 className="h-8 w-8 text-zinc-700" />
              <p className="text-sm font-medium text-zinc-200">
                Select a proforma to inspect
              </p>
              <p className="max-w-sm text-xs text-zinc-400">
                Inspect Portal Proforma, Google Drive JD, extracted skills, tracking notes, or jump straight to Skill Matcher.
              </p>
            </div>
          ) : (
            <div className="flex flex-1 flex-col overflow-y-auto p-5">
              {/* High-Priority Top Summary Header (Exact Sequence: 1. Company Name, 2. Role, 3. Compensation, 4. Location, 5. Joining) */}
              <div className="border-b border-zinc-800 pb-4">
                {/* 1. Company Name */}
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-bold tracking-tight text-zinc-100">
                    {activeData.company_name}
                  </h2>
                  {isCustomActive && (
                    <span className="rounded border border-teal-500/35 bg-teal-500/12 px-2 py-0.5 text-[10px] font-medium text-teal-300">
                      Off-Campus
                    </span>
                  )}
                </div>

                {/* 2. Role + profile/sub-profile badge */}
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium text-zinc-300">
                    {activeData.role}
                  </p>
                  <span
                    className={`rounded border px-2 py-0.5 text-[11px] font-medium ${getProfileBadgeStyle(
                      activeData.profile_category
                    )}`}
                  >
                    {activeData.profile_category || "Other"}
                  </span>
                  {activeData.sub_profile && (
                    <span className="rounded border border-orange-500/35 bg-orange-500/12 px-2 py-0.5 text-[11px] font-medium text-orange-300">
                      {activeData.sub_profile}
                    </span>
                  )}
                </div>

                {/* 3. Compensation: CTC and Base / Fixed side by side */}
                <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="rounded-lg border border-zinc-800/90 bg-zinc-950/75 px-3 py-2">
                    <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                      CTC
                    </div>
                    {activeData.ctc ? (
                      <div className="mt-0.5 text-sm font-semibold text-emerald-300">
                        {activeData.ctc}
                      </div>
                    ) : (
                      <div className="mt-0.5 min-h-[20px]" aria-hidden="true" />
                    )}
                  </div>

                  {activeData.base_salary ? (
                    <div className="rounded-lg border border-zinc-800/90 bg-zinc-950/75 px-3 py-2">
                      <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                        Base / Fixed
                      </div>
                      <div className="mt-0.5 text-sm font-semibold text-zinc-100">
                        {activeData.base_salary}
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-zinc-800/50 bg-zinc-950/35 px-3 py-2">
                      <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-600">
                        Base / Fixed
                      </div>
                      <div className="mt-0.5 min-h-[20px]" aria-hidden="true" />
                    </div>
                  )}
                </div>

                {/* 4. Location */}
                <div className="mt-2.5 space-y-1.5 text-xs">
                  <div className="flex items-center gap-2 rounded-lg border border-zinc-800/70 bg-zinc-950/50 px-3 py-1.5">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                    <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                      Location
                    </span>
                    {activeData.location && (
                      <span className="text-zinc-200">{activeData.location}</span>
                    )}
                  </div>

                  {/* 5. Joining */}
                  <div className="flex items-center gap-2 rounded-lg border border-zinc-800/70 bg-zinc-950/50 px-3 py-1.5">
                    <Calendar className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                      Joining
                    </span>
                    {activeData.joining && (
                      <span className="text-zinc-200">{activeData.joining}</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Compact Controls: Check Resume Match + Star + Status */}
              <div className="mt-3.5 flex flex-wrap items-center gap-2">
                {onCheckResumeMatch && (
                  <button
                    type="button"
                    onClick={() =>
                      onCheckResumeMatch({
                        source: activeData.source || "ras",
                        id: activeData.id,
                        company_name: activeData.company_name,
                        role: activeData.role,
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
                  >
                    Check Skill Match
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}

                {!isCustomActive && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleToggleStar(activeData)}
                      disabled={updatingTracking}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                        activeData.is_starred
                          ? "border-amber-400/50 bg-amber-500/15 text-amber-300"
                          : "border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-zinc-600"
                      }`}
                    >
                      <Star
                        className={`h-3.5 w-3.5 ${
                          activeData.is_starred
                            ? "fill-amber-400 text-amber-400"
                            : ""
                        }`}
                      />
                      {activeData.is_starred ? "Starred" : "Star"}
                    </button>

                    <select
                      aria-label="Application status"
                      value={activeData.status || "unreviewed"}
                      disabled={updatingTracking}
                      onChange={(e) => handleStatusChange(e.target.value)}
                      className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs font-medium text-zinc-200 outline-none focus:border-cyan-400"
                    >
                      {STATUS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </>
                )}
              </div>

              {detailError && (
                <div className="mt-3 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                  {detailError}
                </div>
              )}

              {/* Extracted Skills */}
              {activeSkills.length > 0 && (
                <div className="mt-4">
                  <div className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                    Detected Skills ({activeSkills.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {activeSkills.map((sk) => {
                      const isFiltered = skillsFilter.includes(sk);
                      return (
                        <button
                          key={sk}
                          type="button"
                          onClick={() => toggleSkillFilter(sk)}
                          className={`rounded-md border px-2 py-0.5 text-xs transition ${
                            isFiltered
                              ? "border-emerald-400 bg-emerald-500/20 text-emerald-300"
                              : "border-zinc-700 bg-zinc-950/70 text-zinc-300 hover:border-teal-400/50 hover:text-teal-300"
                          }`}
                        >
                          {sk}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Personal Notes (for indexed JDs) */}
              {!isCustomActive && (
                <div className="mt-4">
                  <div className="mb-1.5 flex items-center justify-between">
                    <label
                      htmlFor="explorer-notes"
                      className="text-[11px] font-medium uppercase tracking-wider text-zinc-400"
                    >
                      Personal Notes
                    </label>
                    <span className="text-[11px] text-zinc-400">
                      {notesSaveState === "saving" && (
                        <span className="inline-flex items-center gap-1 text-teal-300">
                          <Loader2 className="h-3 w-3 animate-spin" /> Saving...
                        </span>
                      )}
                      {notesSaveState === "saved" && (
                        <span className="inline-flex items-center gap-1 text-emerald-400">
                          <CheckCircle2 className="h-3 w-3" /> Saved
                        </span>
                      )}
                      {notesSaveState === "error" && (
                        <span className="text-rose-400">Failed to save</span>
                      )}
                    </span>
                  </div>
                  <textarea
                    id="explorer-notes"
                    rows={2}
                    value={notesDraft}
                    onChange={(e) => {
                      setNotesDraft(e.target.value);
                      if (notesSaveState === "saved") setNotesSaveState("idle");
                    }}
                    onBlur={() => {
                      if (
                        activeItemRef.current &&
                        notesDraft !== lastSavedNotesRef.current
                      ) {
                        if (notesTimerRef.current)
                          clearTimeout(notesTimerRef.current);
                        saveNotesNow(activeItemRef.current, notesDraft);
                      }
                    }}
                    placeholder="Prep topics, referral contact, OA date..."
                    className="w-full rounded-lg border border-zinc-700/80 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 placeholder-zinc-500 outline-none focus:border-cyan-400"
                  />
                </div>
              )}

              {/* View Detailed Proforma Toggle Button */}
              <div className="mt-4 border-t border-zinc-800/80 pt-4">
                <button
                  type="button"
                  onClick={() => setShowDetails((v) => !v)}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-zinc-700 bg-zinc-950 px-4 py-2 text-xs font-semibold text-zinc-200 transition hover:border-cyan-400/60 hover:bg-zinc-800 hover:text-zinc-100"
                >
                  <FileText className="h-3.5 w-3.5 text-cyan-400" />
                  <span>
                    {showDetails ? "Hide Details" : "View Detailed Proforma"}
                  </span>
                  {showDetails ? (
                    <ChevronUp className="h-3.5 w-3.5 text-zinc-400" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
                  )}
                </button>
              </div>

              {/* Expanded Detailed Proforma (Package, Eligibility, Portal Proforma & Drive JD Tabs) */}
              {showDetails && (
                <div className="mt-4 space-y-3">
                  {activeData.eligibility && (
                    <div className="space-y-2 rounded-lg border border-zinc-800/80 bg-zinc-950/60 p-3.5 text-xs">
                      <div>
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                          Eligibility
                        </div>
                        <p className="mt-0.5 whitespace-pre-wrap text-zinc-200">
                          {activeData.eligibility}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Document Tabs */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800">
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => setActiveDocTab("portal")}
                        className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition ${
                          activeDocTab === "portal"
                            ? "border-cyan-400 text-zinc-100"
                            : "border-transparent text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Indexed JD
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveDocTab("drive")}
                        className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition ${
                          activeDocTab === "drive"
                            ? "border-orange-400 text-orange-300"
                            : "border-transparent text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        <HardDrive className="h-3.5 w-3.5" />
                        Drive JD
                        {driveText && (
                          <span className="h-1.5 w-1.5 rounded-full bg-orange-400" />
                        )}
                      </button>
                    </div>

                    {driveUrls.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {driveUrls.map((url, idx) => (
                          <a
                            key={`${url}-${idx}`}
                            href={url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-orange-400 hover:underline"
                          >
                            Drive Link {driveUrls.length > 1 ? idx + 1 : ""}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Document Body */}
                  <div className="rounded-lg border border-zinc-800/80 bg-zinc-950/70 p-4">
                    {detailLoading ? (
                      <div className="flex h-36 items-center justify-center gap-2 text-xs text-zinc-400">
                        <Loader2 className="h-4 w-4 animate-spin text-teal-400" />
                        Loading full JD text...
                      </div>
                    ) : activeDocTab === "portal" ? (
                      portalText ? (
                        <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-zinc-200">
                          {portalText}
                        </pre>
                      ) : (
                        <p className="text-xs text-zinc-500">
                          No indexed JD text available.
                        </p>
                      )
                    ) : driveText ? (
                      <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-zinc-200">
                        {driveText}
                      </pre>
                    ) : (
                      <div className="py-8 text-center text-xs text-zinc-500">
                        No attached Drive JD document for this role.
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
