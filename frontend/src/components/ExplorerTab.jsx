import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Calendar,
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

const SORT_OPTIONS = [
  { value: "newest", label: "Newest" },
  { value: "ctc_desc", label: "CTC: High → Low" },
  { value: "ctc_asc", label: "CTC: Low → High" },
  { value: "base_desc", label: "Base: High → Low" },
];

const MIN_CTC_OPTIONS = [
  { value: "", label: "All" },
  { value: "10", label: "10+" },
  { value: "20", label: "20+" },
  { value: "30", label: "30+" },
];

const STATUS_OPTIONS = [
  {
    value: "unreviewed",
    label: "Unreviewed",
    style:
      "border-light-outline bg-light-surface-subtle text-light-on-surface-muted dark:border-dark-outline dark:bg-dark-surface-subtle dark:text-dark-on-surface-muted",
  },
  {
    value: "interested",
    label: "Interested",
    style:
      "border-transparent bg-light-emerald-soft text-light-on-emerald-soft dark:bg-dark-emerald-soft dark:text-dark-on-emerald-soft",
  },
  {
    value: "prep",
    label: "Prep",
    style:
      "border-transparent bg-light-primary-soft text-light-on-primary-soft dark:bg-dark-primary-soft dark:text-dark-on-primary-soft",
  },
  {
    value: "applied",
    label: "Applied",
    style:
      "border-transparent bg-light-emerald-soft text-light-on-emerald-soft dark:bg-dark-emerald-soft dark:text-dark-on-emerald-soft",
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
  const [sortBy, setSortBy] = useState("newest");
  const [minCtc, setMinCtc] = useState("");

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
          sort: sortBy,
          min_ctc: minCtc || undefined,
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
    sortBy,
    minCtc,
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
        sort: sortBy,
        min_ctc: minCtc || undefined,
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
    starredOnly ||
    sortBy !== "newest" ||
    Boolean(minCtc);

  const clearAllFilters = () => {
    setSearchInput("");
    setDebouncedSearch("");
    setProfile("All");
    setSubProfile("All");
    setSkillsFilter([]);
    setStatusFilter("");
    setStarredOnly(false);
    setSortBy("newest");
    setMinCtc("");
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
    <div className="flex h-full flex-col gap-5">
      {/* Top Filter Toolbar Card */}
      <section
        aria-label="Job description filters"
        className="flex flex-col gap-3 rounded-card border border-light-outline bg-light-surface p-4 dark:border-dark-outline dark:bg-dark-surface"
      >
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-[240px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-light-on-surface-muted dark:text-dark-on-surface-muted" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search company, role, or stack e.g. RAG, C++, PostgreSQL..."
              className="w-full rounded-lg border border-light-outline bg-light-surface py-2 pl-9 pr-8 font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-muted focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary-soft dark:border-dark-outline dark:bg-dark-canvas dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-muted dark:focus:border-dark-primary dark:focus:ring-dark-primary-soft"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer text-light-on-surface-muted hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:text-dark-on-surface"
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
            className="max-w-[200px] cursor-pointer rounded-lg border border-light-outline bg-light-surface px-3 py-2 font-label text-label-lg text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary"
          >
            <option value="">
              {skillsFilter.length > 0 ? "+ Add Skill Filter..." : "+ Filter by Skill"}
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
            className="cursor-pointer rounded-lg border border-light-outline bg-light-surface px-3 py-2 font-label text-label-lg text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary"
          >
            <option value="">Status: All</option>
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Sort proformas"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="cursor-pointer rounded-lg border border-light-outline bg-light-surface px-3 py-2 font-label text-label-lg text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary"
          >
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <div
            role="group"
            aria-label="Minimum CTC (INR LPA)"
            className="inline-flex items-center gap-1 rounded-lg border border-light-outline bg-light-surface-subtle p-1 dark:border-dark-outline dark:bg-dark-surface-subtle"
          >
            <span className="px-1.5 font-label text-label-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
              CTC (LPA)
            </span>
            {MIN_CTC_OPTIONS.map((opt) => {
              const active = minCtc === opt.value;
              return (
                <button
                  key={opt.value || "all"}
                  type="button"
                  onClick={() => setMinCtc(opt.value)}
                  className={`cursor-pointer rounded-md px-2 py-1 font-label text-label-sm transition-colors duration-100 ease-out ${
                    active
                      ? "bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
                      : "text-light-on-surface-muted hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:text-dark-on-surface"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setStarredOnly((v) => !v)}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-2 font-label text-label-lg transition-colors duration-100 ease-out ${
              starredOnly
                ? "border-light-amber/40 bg-light-amber-soft text-light-on-amber-soft dark:border-dark-amber/50 dark:bg-dark-amber-soft dark:text-dark-on-amber-soft"
                : "border-light-outline bg-light-surface text-light-on-surface hover:border-light-outline-strong dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface dark:hover:border-dark-outline-strong"
            }`}
          >
            <Star
              className={`h-4 w-4 ${
                starredOnly
                  ? "fill-light-amber text-light-amber dark:fill-dark-amber dark:text-dark-amber"
                  : "text-light-on-surface-muted dark:text-dark-on-surface-muted"
              }`}
            />
            Starred
          </button>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearAllFilters}
              className="cursor-pointer px-2 py-1 font-label text-label-md text-light-on-surface-muted transition-colors duration-100 hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:text-dark-on-surface"
            >
              Reset
            </button>
          )}

          <span className="ml-auto font-mono text-mono-sm text-light-on-surface-muted tabular-nums dark:text-dark-on-surface-muted">
            {listLoading
              ? "Loading..."
              : `Showing ${items.length} of ${totalCount}`}
          </span>

          {onOpenAddJd && (
            <button
              type="button"
              onClick={onOpenAddJd}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-light-ink-navy px-3 py-2 font-label text-label-lg text-light-on-ink-navy transition-opacity duration-100 hover:opacity-90 dark:bg-dark-ink-navy dark:text-dark-on-ink-navy"
            >
              <PlusCircle className="h-3.5 w-3.5" />
              Add JD
            </button>
          )}
        </div>

        {/* Active Multi-Skill Filter Chips */}
        {skillsFilter.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-light-outline pt-2.5 dark:border-dark-outline">
            <span className="mr-1 font-label text-label-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
              {skillsFilter.length > 1 ? "Active skills (all):" : "Active skill:"}
            </span>
            {skillsFilter.map((sk) => (
              <span
                key={sk}
                className="inline-flex items-center gap-1 rounded-full bg-light-primary-soft px-2.5 py-1 font-label text-label-sm text-light-on-primary-soft dark:bg-dark-primary-soft dark:text-dark-on-primary-soft"
              >
                {sk}
                <button
                  type="button"
                  onClick={() => toggleSkillFilter(sk)}
                  className="cursor-pointer rounded-full p-0.5 hover:opacity-75"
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
                className="ml-1 cursor-pointer font-label text-label-sm text-light-on-surface-muted hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:text-dark-on-surface"
              >
                Clear skills
              </button>
            )}
          </div>
        )}

        {/* Profile + Sub-Profile Pills */}
        <div className="border-t border-light-outline pt-3 dark:border-dark-outline">
          <ProfileFilterBar
            profile={profile}
            subProfile={subProfile}
            profileCounts={profileCounts}
            onProfileChange={setProfile}
            onSubProfileChange={setSubProfile}
            compact
          />
        </div>
      </section>

      {listError && (
        <div className="flex items-center gap-2 rounded-card border border-light-danger/25 bg-light-danger-soft px-4 py-2.5 font-body text-body-sm text-light-on-danger-soft dark:border-dark-danger/35 dark:bg-dark-danger-soft dark:text-dark-on-danger-soft">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{listError}</span>
        </div>
      )}

      {/* 2-Column Split-Screen (40% Left List / 60% Right Inspector) */}
      <div className="grid min-h-[560px] flex-1 grid-cols-1 items-start gap-5 lg:grid-cols-12">
        {/* Left Scrollable List (5 cols ~ 40%) */}
        <div className="flex max-h-[calc(100vh-230px)] flex-col gap-3 overflow-y-auto pr-1 lg:col-span-5">
          {listLoading && items.length === 0 ? (
            <div className="flex h-64 flex-col items-center justify-center gap-2 rounded-card border border-light-outline bg-light-surface text-light-on-surface-muted dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface-muted">
              <Loader2 className="h-5 w-5 animate-spin text-light-primary dark:text-dark-primary" />
              <span className="font-body text-body-sm">Loading proformas...</span>
            </div>
          ) : items.length === 0 ? (
            <div className="flex h-64 flex-col items-center justify-center gap-2 rounded-card border border-light-outline bg-light-surface px-4 text-center dark:border-dark-outline dark:bg-dark-surface">
              <Compass className="h-6 w-6 text-light-on-surface-muted dark:text-dark-on-surface-muted" />
              <p className="font-title text-title-sm text-light-on-surface dark:text-dark-on-surface">
                No matching proformas
              </p>
              <p className="font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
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
                  <article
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
                    className={`flex cursor-pointer flex-col gap-2 rounded-card border p-4 transition-colors duration-100 ease-out ${
                      isSelected
                        ? "border-light-primary bg-light-primary-soft dark:border-dark-primary dark:bg-dark-primary-soft"
                        : "border-light-outline bg-light-surface hover:border-light-outline-strong dark:border-dark-outline dark:bg-dark-surface dark:hover:border-dark-outline-strong"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <h3 className="truncate font-title text-title-sm text-light-on-surface dark:text-dark-on-surface">
                            {item.company_name || "Unknown Company"}
                          </h3>
                          {isCustom && (
                            <span className="shrink-0 rounded-full bg-light-primary-soft px-2 py-0.5 font-label text-[11px] text-light-on-primary-soft dark:bg-dark-primary-soft dark:text-dark-on-primary-soft">
                              Custom
                            </span>
                          )}
                        </div>
                        <p
                          className={`mt-0.5 truncate font-body text-body-md ${
                            isSelected
                              ? "text-light-on-surface dark:text-dark-on-surface"
                              : "text-light-on-surface-muted dark:text-dark-on-surface-muted"
                          }`}
                        >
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
                          className="cursor-pointer rounded p-1 text-light-on-surface-muted transition-colors duration-100 hover:bg-light-surface-subtle hover:text-light-amber dark:text-dark-on-surface-muted dark:hover:bg-dark-surface-subtle dark:hover:text-dark-amber"
                          aria-label={item.is_starred ? "Unstar role" : "Star role"}
                        >
                          <Star
                            className={`h-[18px] w-[18px] ${
                              item.is_starred
                                ? "fill-light-amber text-light-amber dark:fill-dark-amber dark:text-dark-amber"
                                : ""
                            }`}
                          />
                        </button>
                      )}
                    </div>

                    {/* Profile + Status + Drive Badge */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full border px-2 py-0.5 font-label text-label-sm ${getProfileBadgeStyle(
                          item.profile_category
                        )}`}
                      >
                        {item.profile_category || "Other"}
                      </span>

                      <span
                        className={`rounded-full border px-2 py-0.5 font-label text-label-sm ${statusMeta.style}`}
                      >
                        {statusMeta.label}
                      </span>

                      {item.has_drive_jd && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-light-amber-soft px-2 py-0.5 font-label text-label-sm text-light-on-amber-soft dark:bg-dark-amber-soft dark:text-dark-on-amber-soft">
                          <HardDrive className="h-3 w-3" />
                          Drive JD
                        </span>
                      )}
                    </div>

                    {/* Compensation Badges */}
                    {(item.ctc_raw_short ||
                      item.ctc ||
                      item.base_lpa != null ||
                      item.ctc_needs_review) && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(item.ctc_raw_short || item.ctc) && (
                          <span className="rounded-md bg-light-emerald-soft px-2 py-0.5 font-mono text-mono-sm font-medium text-light-on-emerald-soft tabular-nums dark:bg-dark-emerald-soft dark:text-dark-on-emerald-soft">
                            {item.ctc_raw_short || item.ctc}
                          </span>
                        )}
                        {item.base_lpa != null && (
                          <span className="rounded-md bg-light-surface-subtle px-2 py-0.5 font-mono text-mono-sm text-light-on-surface-muted tabular-nums dark:bg-dark-surface-subtle dark:text-dark-on-surface-muted">
                            Base {item.base_lpa}L
                          </span>
                        )}
                        {item.ctc_needs_review && (
                          <span
                            title="Compensation needs manual review — check full JD"
                            className="inline-flex items-center gap-1 rounded-md bg-light-amber-soft px-1.5 py-0.5 font-label text-[11px] text-light-on-amber-soft dark:bg-dark-amber-soft dark:text-dark-on-amber-soft"
                          >
                            <AlertCircle className="h-3 w-3" />
                            Review
                          </span>
                        )}
                      </div>
                    )}

                    {/* Compact Skills: at most 3 pills + "+N" */}
                    {skills.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {skills.slice(0, 3).map((sk) => (
                          <span
                            key={sk}
                            className={`rounded-md px-2 py-0.5 font-mono text-label-sm ${
                              skillsFilter.includes(sk)
                                ? "bg-light-emerald-soft text-light-on-emerald-soft dark:bg-dark-emerald-soft dark:text-dark-on-emerald-soft"
                                : isSelected
                                ? "border border-light-outline bg-light-surface text-light-on-surface dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface"
                                : "bg-light-surface-subtle text-light-on-surface dark:bg-dark-surface-subtle dark:text-dark-on-surface"
                            }`}
                          >
                            {sk}
                          </span>
                        ))}
                        {skills.length > 3 && (
                          <span
                            className={`font-mono text-mono-sm tabular-nums ${
                              isSelected
                                ? "text-light-on-primary-soft dark:text-dark-on-primary-soft"
                                : "text-light-on-surface-muted dark:text-dark-on-surface-muted"
                            }`}
                          >
                            +{skills.length - 3}
                          </span>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}

              {hasMore && (
                <button
                  type="button"
                  onClick={handleLoadMore}
                  disabled={loadingMore}
                  className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-light-outline bg-light-surface py-3 font-label text-label-lg text-light-on-surface tabular-nums transition-colors duration-100 ease-out hover:border-light-outline-strong hover:bg-light-surface-subtle disabled:opacity-50 dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface dark:hover:border-dark-outline-strong dark:hover:bg-dark-surface-subtle"
                >
                  {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Load More (showing {items.length} of {totalCount})
                </button>
              )}
            </>
          )}
        </div>

        {/* Right Detail Pane (7 cols ~ 60%) */}
        <article className="flex max-h-[calc(100vh-230px)] flex-col overflow-hidden rounded-card border border-light-outline bg-light-surface dark:border-dark-outline dark:bg-dark-surface lg:col-span-7">
          {!activeData ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-10 text-center">
              <Building2 className="h-8 w-8 text-light-on-surface-muted dark:text-dark-on-surface-muted" />
              <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Select a proforma to inspect
              </p>
              <p className="max-w-sm font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                Inspect Indexed JD, Google Drive JD, extracted skills, tracking notes, or jump straight to Skill Matcher.
              </p>
            </div>
          ) : (
            <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-5 sm:p-6">
              {/* High-Priority Top Summary Header (Exact Sequence: 1. Company Name, 2. Role, 3. Compensation, 4. Location, 5. Joining) */}
              <header className="flex flex-col gap-3 border-b border-light-outline pb-5 dark:border-dark-outline">
                {/* 1. Badges & ID */}
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full border px-2.5 py-0.5 font-label text-label-sm ${getProfileBadgeStyle(
                      activeData.profile_category
                    )}`}
                  >
                    {activeData.profile_category || "Other"}
                  </span>
                  {activeData.sub_profile && (
                    <span className="rounded-full bg-light-primary-soft px-2.5 py-0.5 font-label text-label-sm text-light-on-primary-soft dark:bg-dark-primary-soft dark:text-dark-on-primary-soft">
                      {activeData.sub_profile}
                    </span>
                  )}
                  {!isCustomActive && (
                    <span
                      className={`rounded-full border px-2.5 py-0.5 font-label text-label-sm ${
                        getStatusMeta(activeData.status || "unreviewed").style
                      }`}
                    >
                      {getStatusMeta(activeData.status || "unreviewed").label}
                    </span>
                  )}
                  {isCustomActive && (
                    <span className="rounded-full bg-light-amber-soft px-2.5 py-0.5 font-label text-label-sm text-light-on-amber-soft dark:bg-dark-amber-soft dark:text-dark-on-amber-soft">
                      Off-Campus (Local)
                    </span>
                  )}
                  {activeData.id != null && (
                    <span className="font-mono text-mono-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                      ID: {isCustomActive ? `custom_${activeData.id}` : `ras_${activeData.id}`}
                    </span>
                  )}
                </div>

                {/* 1 & 2. Company Name — Role */}
                <div>
                  <h2 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
                    {activeData.company_name}
                    {activeData.role ? ` — ${activeData.role}` : ""}
                  </h2>
                </div>

                {/* 3. Compensation: CTC and Base / Fixed side by side */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-lg bg-light-surface-subtle px-4 py-2.5 dark:bg-dark-surface-subtle">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-label text-label-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                        CTC
                      </span>
                      {activeData.ctc_needs_review && (
                        <span
                          title="Compensation needs manual review — check full JD"
                          className="inline-flex items-center gap-1 rounded-md bg-light-amber-soft px-1.5 py-0.5 font-label text-[11px] text-light-on-amber-soft dark:bg-dark-amber-soft dark:text-dark-on-amber-soft"
                        >
                          <AlertCircle className="h-3 w-3" />
                          Review
                        </span>
                      )}
                    </div>
                    {activeData.ctc_raw_short || activeData.ctc ? (
                      <div className="mt-0.5 font-label text-label-lg font-semibold text-light-emerald dark:text-dark-emerald">
                        {activeData.ctc_raw_short || activeData.ctc}
                      </div>
                    ) : (
                      <div className="mt-0.5 min-h-[18px]" aria-hidden="true" />
                    )}
                  </div>

                  <div className="rounded-lg bg-light-surface-subtle px-4 py-2.5 dark:bg-dark-surface-subtle">
                    <div className="font-label text-label-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                      Base / Fixed
                    </div>
                    {activeData.base_salary || activeData.base_lpa != null ? (
                      <div className="mt-0.5 font-label text-label-lg font-semibold text-light-on-surface dark:text-dark-on-surface">
                        {activeData.base_salary || `Base ${activeData.base_lpa}L`}
                      </div>
                    ) : (
                      <div className="mt-0.5 min-h-[18px]" aria-hidden="true" />
                    )}
                  </div>
                </div>

                {/* 4. Location & 5. Joining Slim Strips */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex items-center justify-between gap-2 rounded-lg bg-light-surface-subtle px-4 py-2 dark:bg-dark-surface-subtle">
                    <span className="inline-flex items-center gap-1.5 font-label text-label-md text-light-on-surface-muted dark:text-dark-on-surface-muted">
                      <MapPin className="h-3.5 w-3.5 shrink-0" />
                      Location
                    </span>
                    <span className="truncate font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                      {activeData.location || ""}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-lg bg-light-surface-subtle px-4 py-2 dark:bg-dark-surface-subtle">
                    <span className="inline-flex items-center gap-1.5 font-label text-label-md text-light-on-surface-muted dark:text-dark-on-surface-muted">
                      <Calendar className="h-3.5 w-3.5 shrink-0" />
                      Joining
                    </span>
                    <span className="truncate font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                      {activeData.joining || ""}
                    </span>
                  </div>
                </div>
              </header>

              {/* Action Row */}
              <div className="flex flex-wrap items-center gap-3">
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
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-light-primary px-4 py-2 font-label text-label-lg text-light-on-primary transition-opacity duration-100 ease-out hover:opacity-90 dark:bg-dark-primary dark:text-dark-on-primary"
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
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-2 font-label text-label-lg transition-colors duration-100 ease-out ${
                        activeData.is_starred
                          ? "border-light-amber/35 bg-light-amber-soft text-light-on-amber-soft dark:border-dark-amber/40 dark:bg-dark-amber-soft dark:text-dark-on-amber-soft"
                          : "border-light-outline bg-light-surface text-light-on-surface hover:border-light-outline-strong dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface dark:hover:border-dark-outline-strong"
                      }`}
                    >
                      <Star
                        className={`h-4 w-4 ${
                          activeData.is_starred
                            ? "fill-light-amber text-light-amber dark:fill-dark-amber dark:text-dark-amber"
                            : "text-light-on-surface-muted dark:text-dark-on-surface-muted"
                        }`}
                      />
                      {activeData.is_starred ? "Starred" : "Star"}
                    </button>

                    <div className="ml-auto flex items-center gap-2">
                      <label
                        htmlFor="jd-status-select"
                        className="font-label text-label-md text-light-on-surface-muted dark:text-dark-on-surface-muted"
                      >
                        Status:
                      </label>
                      <select
                        id="jd-status-select"
                        aria-label="Application status"
                        value={activeData.status || "unreviewed"}
                        disabled={updatingTracking}
                        onChange={(e) => handleStatusChange(e.target.value)}
                        className="cursor-pointer rounded-lg border border-light-outline bg-light-surface px-3 py-2 font-label text-label-lg text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary"
                      >
                        {STATUS_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
              </div>

              {detailError && (
                <div className="rounded-lg border border-light-amber/30 bg-light-amber-soft px-3 py-2 font-body text-body-sm text-light-on-amber-soft dark:border-dark-amber/40 dark:bg-dark-amber-soft dark:text-dark-on-amber-soft">
                  {detailError}
                </div>
              )}

              {/* Interactive Detected Skills */}
              {activeSkills.length > 0 && (
                <div className="flex flex-col gap-2">
                  <h3 className="font-title text-title-sm text-light-on-surface dark:text-dark-on-surface">
                    Detected Skills ({activeSkills.length})
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {activeSkills.map((sk) => {
                      const isFiltered = skillsFilter.includes(sk);
                      return (
                        <button
                          key={sk}
                          type="button"
                          onClick={() => toggleSkillFilter(sk)}
                          className={`cursor-pointer rounded-full px-3 py-1 font-label text-label-md transition-colors duration-100 ease-out ${
                            isFiltered
                              ? "border border-light-primary bg-light-primary-soft text-light-on-primary-soft dark:border-dark-primary dark:bg-dark-primary-soft dark:text-dark-on-primary-soft"
                              : "border border-transparent bg-light-emerald-soft text-light-on-emerald-soft hover:border-light-emerald/40 dark:bg-dark-emerald-soft dark:text-dark-on-emerald-soft dark:hover:border-dark-emerald/40"
                          }`}
                        >
                          {sk}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 2-Row Personal Notes Textarea (for indexed JDs) */}
              {!isCustomActive && (
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="explorer-notes"
                      className="font-title text-title-sm text-light-on-surface dark:text-dark-on-surface"
                    >
                      Personal Notes
                    </label>
                    <span className="font-label text-label-sm">
                      {notesSaveState === "saving" && (
                        <span className="inline-flex items-center gap-1 text-light-primary dark:text-dark-primary">
                          <Loader2 className="h-3 w-3 animate-spin" /> Saving...
                        </span>
                      )}
                      {notesSaveState === "saved" && (
                        <span className="inline-flex items-center gap-1.5 text-light-on-emerald-soft dark:text-dark-on-emerald-soft">
                          <span className="inline-block h-1.5 w-1.5 rounded-full bg-light-emerald dark:bg-dark-emerald" />
                          Saved locally
                        </span>
                      )}
                      {notesSaveState === "idle" && notesDraft && (
                        <span className="inline-flex items-center gap-1.5 text-light-on-emerald-soft dark:text-dark-on-emerald-soft">
                          <span className="inline-block h-1.5 w-1.5 rounded-full bg-light-emerald dark:bg-dark-emerald" />
                          Saved locally
                        </span>
                      )}
                      {notesSaveState === "error" && (
                        <span className="text-light-danger dark:text-dark-danger">
                          Failed to save
                        </span>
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
                    className="w-full rounded-lg border border-light-outline bg-light-canvas px-3 py-2 font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-muted focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary-soft dark:border-dark-outline dark:bg-dark-canvas dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-muted dark:focus:border-dark-primary dark:focus:ring-dark-primary-soft"
                  />
                </div>
              )}

              {/* View Detailed Proforma Toggle */}
              <div className="border-t border-light-outline pt-4 dark:border-dark-outline">
                <button
                  type="button"
                  onClick={() => setShowDetails((v) => !v)}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-light-outline bg-light-surface-subtle px-4 py-2.5 font-label text-label-lg text-light-on-surface transition-colors duration-100 ease-out hover:border-light-outline-strong dark:border-dark-outline dark:bg-dark-surface-subtle dark:text-dark-on-surface dark:hover:border-dark-outline-strong"
                >
                  <FileText className="h-4 w-4 text-light-primary dark:text-dark-primary" />
                  <span>
                    {showDetails ? "Hide Details" : "View Detailed Proforma"}
                  </span>
                  {showDetails ? (
                    <ChevronUp className="h-4 w-4 text-light-on-surface-muted dark:text-dark-on-surface-muted" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-light-on-surface-muted dark:text-dark-on-surface-muted" />
                  )}
                </button>
              </div>

              {/* Expanded Detailed Proforma (Eligibility, Indexed JD & Drive JD Tabs) */}
              {showDetails && (
                <div className="flex flex-col gap-3">
                  {activeData.eligibility && (
                    <div className="rounded-lg border border-light-outline bg-light-canvas p-4 dark:border-dark-outline dark:bg-dark-canvas">
                      <div className="font-label text-label-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                        Eligibility
                      </div>
                      <p className="mt-1 whitespace-pre-wrap font-body text-body-sm text-light-on-surface dark:text-dark-on-surface">
                        {activeData.eligibility}
                      </p>
                    </div>
                  )}

                  {/* Segmented Document Tabs */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-title text-title-sm text-light-on-surface dark:text-dark-on-surface">
                      Full Job Description
                    </h3>
                    <div className="flex flex-wrap items-center gap-3">
                      {driveUrls.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {driveUrls.map((url, idx) => (
                            <a
                              key={`${url}-${idx}`}
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-label text-label-md text-light-primary hover:underline dark:text-dark-primary"
                            >
                              Drive Link {driveUrls.length > 1 ? idx + 1 : ""}
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          ))}
                        </div>
                      )}
                      <div className="inline-flex rounded-lg border border-light-outline bg-light-surface-subtle p-1 dark:border-dark-outline dark:bg-dark-surface-subtle">
                        <button
                          type="button"
                          onClick={() => setActiveDocTab("portal")}
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1 font-label text-label-md transition-colors duration-100 ${
                            activeDocTab === "portal"
                              ? "bg-light-surface text-light-on-surface shadow-sm dark:bg-dark-surface dark:text-dark-on-surface"
                              : "text-light-on-surface-muted hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:text-dark-on-surface"
                          }`}
                        >
                          <FileText className="h-3.5 w-3.5" />
                          Indexed JD
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveDocTab("drive")}
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1 font-label text-label-md transition-colors duration-100 ${
                            activeDocTab === "drive"
                              ? "bg-light-surface text-light-on-surface shadow-sm dark:bg-dark-surface dark:text-dark-on-surface"
                              : "text-light-on-surface-muted hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:text-dark-on-surface"
                          }`}
                        >
                          <HardDrive className="h-3.5 w-3.5" />
                          Drive JD
                          {driveText && (
                            <span className="h-1.5 w-1.5 rounded-full bg-light-amber dark:bg-dark-amber" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Document Body */}
                  <div className="rounded-lg border border-light-outline bg-light-canvas p-4 dark:border-dark-outline dark:bg-dark-canvas">
                    {detailLoading ? (
                      <div className="flex h-36 items-center justify-center gap-2 font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                        <Loader2 className="h-4 w-4 animate-spin text-light-primary dark:text-dark-primary" />
                        Loading full JD text...
                      </div>
                    ) : activeDocTab === "portal" ? (
                      portalText ? (
                        <pre className="whitespace-pre-wrap font-body text-body-sm leading-relaxed text-light-on-surface dark:text-dark-on-surface">
                          {portalText}
                        </pre>
                      ) : (
                        <p className="font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                          No indexed JD text available.
                        </p>
                      )
                    ) : driveText ? (
                      <pre className="whitespace-pre-wrap font-body text-body-sm leading-relaxed text-light-on-surface dark:text-dark-on-surface">
                        {driveText}
                      </pre>
                    ) : (
                      <div className="py-8 text-center font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                        No attached Drive JD document for this role.
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </article>
      </div>
    </div>
  );
}
