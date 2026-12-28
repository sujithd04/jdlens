import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  FileSearch,
  Loader2,
  Plus,
  Sparkles,
  Star,
  Trophy,
  X,
  XCircle,
} from "lucide-react";
import { api } from "../api";
import {
  getGuestCustomJdById,
  getGuestCustomJds,
  getGuestStars,
  setGuestSkills,
  toggleGuestSkill,
} from "../guestStorage";
import ProfileFilterBar, {
  getMatchTone,
  getProfileBadgeStyle,
} from "./ProfileFilterBar";

function getTargetKey(target) {
  if (!target) return "";
  return `${target.source || "ras"}::${target.id}`;
}

const SAMPLE_RESUME_TEXT = `Summary: Software & AI/ML Engineer building scalable backend APIs and RAG pipelines.
Technical Skills:
Languages: Python, TypeScript, C++, SQL
Backend & AI: FastAPI, React, PyTorch, RAG, LangChain, REST APIs
Cloud & Databases: PostgreSQL, Docker, Kubernetes, AWS, Redis`;

export default function MatcherTab({
  userId = "guest",
  refreshKey,
  initialTarget = null,
  initialTargetTrigger = 0,
  knownSkills = [],
  profileCounts = [],
  availableSkills = [],
  queuedSkillSet = new Set(),
  onQueueSkill,
  onKnownSkillsUpdated,
  onOpenCopySkills,
}) {
  const textStorageKey = `jdlens_u${userId}_resume_skills_text`;

  const [skillInput, setSkillInput] = useState("");
  const [addingSkill] = useState(false);
  const [showResumeBox, setShowResumeBox] = useState(false);
  const [resumeText, setResumeText] = useState(() => {
    try {
      const saved = localStorage.getItem(textStorageKey);
      return saved !== null ? saved : SAMPLE_RESUME_TEXT;
    } catch {
      return SAMPLE_RESUME_TEXT;
    }
  });
  const [extracting, setExtracting] = useState(false);
  const [extractMessage, setExtractMessage] = useState("");

  const [profile, setProfile] = useState("All");
  const [subProfile, setSubProfile] = useState("All");
  const [starredOnly, setStarredOnly] = useState(false);
  const [rankedItems, setRankedItems] = useState([]);
  const [totalConsidered, setTotalConsidered] = useState(0);
  const [rankLoading, setRankLoading] = useState(false);

  const pendingInitialRef = useRef(
    Boolean(initialTargetTrigger > 0 && initialTarget)
  );
  const [selectedTarget, setSelectedTarget] = useState(() =>
    initialTargetTrigger > 0 && initialTarget
      ? { source: initialTarget.source || "ras", id: initialTarget.id }
      : null
  );
  const [inspectResult, setInspectResult] = useState(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [expandedGaps, setExpandedGaps] = useState({});
  const [error, setError] = useState("");

  useEffect(() => {
    try {
      localStorage.setItem(textStorageKey, resumeText);
    } catch {
      // ignore storage errors
    }
  }, [textStorageKey, resumeText]);

  useEffect(() => {
    if (initialTargetTrigger > 0 && initialTarget) {
      pendingInitialRef.current = true;
      setSelectedTarget({
        source: initialTarget.source || "ras",
        id: initialTarget.id,
      });
    }
  }, [initialTarget, initialTargetTrigger]);

  useEffect(() => {
    let cancelled = false;
    const runRank = async () => {
      setRankLoading(true);
      setError("");
      try {
        const res = await api.rankMatches({
          user_skills: knownSkills,
          profile,
          sub_profile: subProfile,
          starred_only: false,
          limit: starredOnly ? 200 : 50,
        });
        if (cancelled) return;
        const starSet = new Set(getGuestStars());
        let items = (res?.items || []).map((it) => ({
          ...it,
          is_starred: it.source === "ras" ? starSet.has(Number(it.id)) : false,
        }));

        const userSet = new Set(knownSkills.map((s) => s.toLowerCase()));
        const customScored = getGuestCustomJds()
          .filter((cj) => {
            if (profile !== "All" && cj.profile_category !== profile) return false;
            if (subProfile !== "All" && cj.sub_profile !== subProfile) return false;
            return true;
          })
          .map((cj) => {
            const req = Array.from(new Set(cj.skills || []));
            const matched = req.filter((s) => userSet.has(s.toLowerCase()));
            const missing = req.filter((s) => !userSet.has(s.toLowerCase()));
            const pct = req.length ? Math.round((matched.length / req.length) * 1000) / 10 : 0;
            return {
              source: "custom",
              id: cj.id,
              company_name: cj.company_name,
              role: cj.role,
              profile: cj.profile_category || "Custom",
              profile_category: cj.profile_category || "Other",
              sub_profile: cj.sub_profile || "Custom",
              package_info: cj.package_info || "",
              is_starred: false,
              is_scored: req.length > 0,
              match_pct: pct,
              matched_count: matched.length,
              missing_count: missing.length,
              total_required: req.length,
            };
          });

        items = [...customScored, ...items];
        if (starredOnly) {
          items = items.filter((it) => it.is_starred);
        }
        items.sort((a, b) => {
          const aScored = (a.total_required || 0) > 0 ? 0 : 1;
          const bScored = (b.total_required || 0) > 0 ? 0 : 1;
          if (aScored !== bScored) return aScored - bScored;
          if ((b.match_pct || 0) !== (a.match_pct || 0)) {
            return (b.match_pct || 0) - (a.match_pct || 0);
          }
          return (b.matched_count || 0) - (a.matched_count || 0);
        });
        items = items.slice(0, 50);

        setRankedItems(items);
        setTotalConsidered((res?.total_considered ?? 0) + customScored.length);

        setSelectedTarget((prev) => {
          if (pendingInitialRef.current) {
            pendingInitialRef.current = false;
            return prev;
          }
          if (
            prev &&
            items.some(
              (it) =>
                (it.source || "ras") === (prev.source || "ras") &&
                it.id === prev.id
            )
          ) {
            return prev;
          }
          return items.length > 0
            ? { source: items[0].source || "ras", id: items[0].id }
            : null;
        });
      } catch (err) {
        if (!cancelled) {
          setError(err.message || "Failed to rank JDs.");
        }
      } finally {
        if (!cancelled) setRankLoading(false);
      }
    };
    runRank();
    return () => {
      cancelled = true;
    };
  }, [knownSkills, profile, subProfile, starredOnly, refreshKey]);

  useEffect(() => {
    if (!selectedTarget) {
      setInspectResult(null);
      setInspectLoading(false);
      return;
    }
    let cancelled = false;
    const runInspect = async () => {
      setInspectLoading(true);
      setError("");
      try {
        if ((selectedTarget.source || "ras") === "custom") {
          const cj = getGuestCustomJdById(selectedTarget.id);
          if (!cj) throw new Error("Custom JD not found in browser storage.");
          const req = Array.from(new Set(cj.skills || []));
          const userSet = new Set(knownSkills.map((s) => s.toLowerCase()));
          const matched = req.filter((s) => userSet.has(s.toLowerCase()));
          const missing = req.filter((s) => !userSet.has(s.toLowerCase()));
          const pct = req.length ? Math.round((matched.length / req.length) * 1000) / 10 : 0;
          if (!cancelled) {
            setInspectResult({
              source: "custom",
              id: cj.id,
              company_name: cj.company_name,
              role: cj.role,
              profile_category: cj.profile_category || "Other",
              sub_profile: cj.sub_profile || "Custom",
              package_info: cj.package_info || "",
              is_scored: req.length > 0,
              match_pct: pct,
              total_required: req.length,
              matched_skills: matched,
              missing_skills: missing,
              gap_snippets: {},
            });
          }
          return;
        }
        const res = await api.checkMatch({
          user_skills: knownSkills,
          source: selectedTarget.source || "ras",
          item_id: selectedTarget.id,
        });
        if (cancelled) return;
        setInspectResult(res);
      } catch (err) {
        if (!cancelled) {
          setError(err.message || "Failed to inspect JD match.");
        }
      } finally {
        if (!cancelled) setInspectLoading(false);
      }
    };
    runInspect();
    return () => {
      cancelled = true;
    };
  }, [selectedTarget?.source, selectedTarget?.id, knownSkills]);

  const handleAddSkill = (rawSkill) => {
    const cleaned = (rawSkill || skillInput).trim();
    if (!cleaned) return;
    if (knownSkills.some((s) => s.toLowerCase() === cleaned.toLowerCase())) {
      setSkillInput("");
      return;
    }

    const updated = toggleGuestSkill(cleaned, true);
    if (onKnownSkillsUpdated) onKnownSkillsUpdated(updated);
    setSkillInput("");
    setError("");
  };

  const handleRemoveSkill = (skillName) => {
    const updated = toggleGuestSkill(skillName, false);
    if (onKnownSkillsUpdated) onKnownSkillsUpdated(updated);
    setError("");
  };

  const extractAndSyncSkills = async (textToExtract) => {
    setExtracting(true);
    setExtractMessage("");
    setError("");
    try {
      const res = await api.extractSkillsFromText(textToExtract);
      const detected = Array.isArray(res?.detected_skills)
        ? res.detected_skills
        : [];
      if (detected.length > 0) {
        const merged = setGuestSkills([...knownSkills, ...detected]);
        if (onKnownSkillsUpdated) {
          onKnownSkillsUpdated(merged);
        }
        setExtractMessage(
          `Extracted & saved ${detected.length} skills locally!`
        );
      } else {
        setExtractMessage(
          "No catalog skills matched that text \u2014 you can still add custom chips below."
        );
      }
    } catch (err) {
      setError(err.message || "Failed to extract skills from text.");
    } finally {
      setExtracting(false);
    }
  };

  const handleExtractFromResume = async () => {
    if (!resumeText.trim()) return;
    await extractAndSyncSkills(resumeText);
  };

  const handleLoadSampleResume = async () => {
    setResumeText(SAMPLE_RESUME_TEXT);
    setShowResumeBox(true);
    await extractAndSyncSkills(SAMPLE_RESUME_TEXT);
  };

  const handleClearAllSkills = () => {
    const updated = setGuestSkills([]);
    if (onKnownSkillsUpdated) onKnownSkillsUpdated(updated);
    setError("");
  };

  const toggleGapExpand = useCallback((skill) => {
    setExpandedGaps((prev) => ({ ...prev, [skill]: !prev[skill] }));
  }, []);

  const selectedKey = getTargetKey(selectedTarget);

  return (
    <div className="flex flex-col gap-6">
      {/* Consolidated Single Skill Editor */}
      <section
        aria-label="My saved skills"
        className="flex flex-col gap-4 rounded-card border border-light-outline bg-light-surface p-5 sm:p-6 dark:border-dark-outline dark:bg-dark-surface"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
              Skill Matcher &amp; My Skills
            </h1>
            <span className="rounded-full border border-light-outline bg-light-surface-subtle px-3 py-0.5 font-mono text-mono-sm text-light-on-surface tabular-nums dark:border-dark-outline dark:bg-dark-surface-subtle dark:text-dark-on-surface">
              {knownSkills.length} saved
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleLoadSampleResume}
              disabled={extracting}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-light-outline bg-light-surface px-3 py-2 font-label text-label-lg text-light-on-surface transition-colors duration-100 ease-out hover:border-light-outline-strong hover:bg-light-surface-subtle disabled:opacity-50 dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface dark:hover:border-dark-outline-strong dark:hover:bg-dark-surface-subtle"
            >
              {extracting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Load Sample Resume
            </button>
            <button
              type="button"
              onClick={() => setShowResumeBox((v) => !v)}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-2 font-label text-label-lg transition-colors duration-100 ease-out ${
                showResumeBox
                  ? "border-light-primary bg-light-primary-soft text-light-on-primary-soft dark:border-dark-primary dark:bg-dark-primary-soft dark:text-dark-on-primary-soft"
                  : "border-light-outline bg-light-surface text-light-on-surface hover:border-light-outline-strong hover:bg-light-surface-subtle dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface dark:hover:border-dark-outline-strong dark:hover:bg-dark-surface-subtle"
              }`}
            >
              <Sparkles className="h-4 w-4 text-light-primary dark:text-dark-primary" />
              Paste Technical Skills
            </button>
            {knownSkills.length > 0 && (
              <button
                type="button"
                onClick={handleClearAllSkills}
                className="cursor-pointer rounded-lg px-2.5 py-2 font-label text-label-md text-light-on-surface-muted transition-colors duration-100 hover:bg-light-surface-subtle hover:text-light-danger dark:text-dark-on-surface-muted dark:hover:bg-dark-surface-subtle dark:hover:text-dark-danger"
              >
                Clear All
              </button>
            )}
          </div>
        </div>

        <p className="font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
          Single source of truth for your skills. Updates Market Overview readiness, leaderboard rankings, and match gaps live. Uploaded text is sent to Google Gemini for parsing and is not stored on our servers.
        </p>

        {showResumeBox && (
          <div className="flex flex-col gap-3 rounded-lg border border-light-outline bg-light-canvas p-4 dark:border-dark-outline dark:bg-dark-canvas">
            <div className="flex items-start gap-2 rounded-lg border border-light-amber/25 bg-light-amber-soft px-3 py-2 font-body text-body-sm text-light-on-amber-soft dark:border-dark-amber/35 dark:bg-dark-amber-soft dark:text-dark-on-amber-soft">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-light-amber dark:text-dark-amber" />
              <span>
                Only paste the skills under your Technical Skills section for accurate extraction.
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Paste Technical Skills Section
              </span>
              {extractMessage && (
                <span className="font-label text-label-sm text-light-emerald dark:text-dark-emerald">
                  {extractMessage}
                </span>
              )}
            </div>
            <textarea
              rows={4}
              value={resumeText}
              onChange={(e) => setResumeText(e.target.value)}
              placeholder="Paste your Technical Skills section here (e.g. Languages: C++, Python; Frameworks: React, FastAPI; Tools: Docker, PostgreSQL)..."
              className="w-full rounded-lg border border-light-outline bg-light-surface px-3 py-2 font-body text-body-sm leading-relaxed text-light-on-surface placeholder:text-light-on-surface-muted focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary-soft dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-muted dark:focus:border-dark-primary dark:focus:ring-dark-primary-soft"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                Uploaded text is sent to Google Gemini for parsing and is not stored on our servers.
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setResumeText("");
                    setExtractMessage("");
                  }}
                  className="cursor-pointer rounded-lg border border-light-outline bg-light-surface px-3 py-1.5 font-label text-label-md text-light-on-surface-muted transition-colors duration-100 hover:text-light-on-surface dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface-muted dark:hover:text-dark-on-surface"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={handleExtractFromResume}
                  disabled={extracting || !resumeText.trim()}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-light-primary px-3.5 py-1.5 font-label text-label-lg text-light-on-primary transition-opacity duration-100 hover:opacity-90 disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary"
                >
                  {extracting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {extracting ? "Extracting..." : "Extract & Sync Skills"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Autocomplete + Add & Removable Emerald Skill Chips */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <div className="mr-2 flex w-full items-center gap-1.5 sm:w-auto">
            <input
              type="text"
              list="matcher-skill-suggestions"
              value={skillInput}
              onChange={(e) => setSkillInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleAddSkill();
                }
              }}
              placeholder="+ Add skill..."
              aria-label="Add a skill"
              className="w-full rounded-lg border border-light-outline bg-light-canvas px-3 py-1.5 font-body text-body-sm text-light-on-surface placeholder:text-light-on-surface-muted focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary sm:w-48 dark:border-dark-outline dark:bg-dark-canvas dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-muted dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary"
            />
            <datalist id="matcher-skill-suggestions">
              {availableSkills.map((sk) => (
                <option key={sk} value={sk} />
              ))}
            </datalist>
            <button
              type="button"
              onClick={() => handleAddSkill()}
              disabled={addingSkill || !skillInput.trim()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-light-outline bg-light-surface px-2.5 py-1.5 font-label text-label-md text-light-on-surface transition-colors duration-100 hover:border-light-outline-strong hover:bg-light-surface-subtle disabled:opacity-50 dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface dark:hover:border-dark-outline-strong dark:hover:bg-dark-surface-subtle"
            >
              {addingSkill ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              Add
            </button>
            {onOpenCopySkills && (
              <button
                type="button"
                onClick={() => onOpenCopySkills("current")}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-light-outline bg-light-surface px-2.5 py-1.5 font-label text-label-md text-light-on-surface transition-colors duration-100 hover:border-light-primary/60 hover:text-light-primary dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface dark:hover:border-dark-primary/60 dark:hover:text-dark-primary"
              >
                <ClipboardCopy className="h-3.5 w-3.5" />
                Copy Skills
              </button>
            )}
          </div>

          {knownSkills.length === 0 ? (
            <span className="font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
              No skills added yet &mdash; type a skill above or click Load Sample Resume to begin matching.
            </span>
          ) : (
            knownSkills.map((sk) => (
              <span
                key={sk}
                className="inline-flex items-center gap-1.5 rounded-full bg-light-emerald-soft px-3 py-1 font-label text-label-md text-light-on-emerald-soft dark:bg-dark-emerald-soft dark:text-dark-on-emerald-soft"
              >
                <span>{sk}</span>
                <button
                  type="button"
                  onClick={() => handleRemoveSkill(sk)}
                  className="cursor-pointer rounded-full opacity-75 transition-opacity hover:opacity-100"
                  aria-label={`Remove ${sk}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))
          )}
        </div>
      </section>

      {error && (
        <div className="flex items-center gap-2 rounded-card border border-light-danger/25 bg-light-danger-soft px-4 py-2.5 font-body text-body-sm text-light-on-danger-soft dark:border-dark-danger/35 dark:bg-dark-danger-soft dark:text-dark-on-danger-soft">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* 2-Column Workspace (50/50) */}
      <section className="grid grid-cols-1 items-start gap-6 xl:grid-cols-12">
        {/* Left Card: Ranked Fit Leaderboard (6 cols) */}
        <article className="flex flex-col gap-4 rounded-card border border-light-outline bg-light-surface p-5 sm:p-6 dark:border-dark-outline dark:bg-dark-surface xl:col-span-6">
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2">
                <Trophy className="h-4 w-4 text-light-amber dark:text-dark-amber" />
                <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                  Ranked Fit Leaderboard
                </h2>
              </div>

              <div className="inline-flex rounded-lg border border-light-outline bg-light-surface-subtle p-1 dark:border-dark-outline dark:bg-dark-surface-subtle">
                <button
                  type="button"
                  onClick={() => setStarredOnly(false)}
                  className={`cursor-pointer rounded-md px-2.5 py-1 font-label text-label-sm transition-colors duration-100 ${
                    !starredOnly
                      ? "bg-light-surface text-light-on-surface shadow-sm dark:bg-dark-surface dark:text-dark-on-surface"
                      : "text-light-on-surface-muted hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:text-dark-on-surface"
                  }`}
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => setStarredOnly(true)}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1 font-label text-label-sm transition-colors duration-100 ${
                    starredOnly
                      ? "bg-light-amber-soft text-light-on-amber-soft shadow-sm dark:bg-dark-amber-soft dark:text-dark-on-amber-soft"
                      : "text-light-on-surface-muted hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:text-dark-on-surface"
                  }`}
                >
                  <Star
                    className={`h-3 w-3 ${
                      starredOnly
                        ? "fill-light-amber text-light-amber dark:fill-dark-amber dark:text-dark-amber"
                        : ""
                    }`}
                  />
                  Starred
                </button>
              </div>
            </div>

            <span className="font-mono text-mono-sm text-light-on-surface-muted tabular-nums dark:text-dark-on-surface-muted">
              {rankLoading
                ? "Ranking..."
                : `Top ${rankedItems.length} of ${totalConsidered}`}
            </span>
          </header>

          <div className="border-b border-light-outline pb-3 dark:border-dark-outline">
            <ProfileFilterBar
              profile={profile}
              subProfile={subProfile}
              profileCounts={profileCounts}
              onProfileChange={setProfile}
              onSubProfileChange={setSubProfile}
              compact
            />
          </div>

          <div className="flex max-h-[620px] flex-1 flex-col gap-3 overflow-y-auto pr-1">
            {rankLoading && rankedItems.length === 0 ? (
              <div className="flex h-48 items-center justify-center gap-2 font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                <Loader2 className="h-4 w-4 animate-spin text-light-primary dark:text-dark-primary" />
                Ranking JDs against your skills...
              </div>
            ) : rankedItems.length === 0 ? (
              <div className="py-12 text-center font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                {starredOnly
                  ? "No starred JDs match this filter. Star roles in JD Explorer first."
                  : "No JDs found for this profile filter."}
              </div>
            ) : (
              rankedItems.map((item, idx) => {
                const key = `${item.source || "ras"}::${item.id}`;
                const isSelected = key === selectedKey;
                const isScored = (item.total_required || 0) > 0;
                const tone = getMatchTone(item.match_pct);
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() =>
                      setSelectedTarget({
                        source: item.source || "ras",
                        id: item.id,
                      })
                    }
                    className={`flex w-full cursor-pointer flex-col gap-2 rounded-lg border p-4 text-left transition-colors duration-100 ease-out ${
                      !isScored
                        ? isSelected
                          ? "border-light-primary bg-light-primary-soft shadow-sm dark:border-dark-primary dark:bg-dark-primary-soft"
                          : "border-light-outline bg-light-canvas hover:border-light-outline-strong dark:border-dark-outline dark:bg-dark-canvas dark:hover:border-dark-outline-strong"
                        : isSelected
                        ? "border-light-primary bg-light-primary-soft shadow-sm dark:border-dark-primary dark:bg-dark-primary-soft"
                        : "border-light-outline bg-light-surface hover:border-light-outline-strong dark:border-dark-outline dark:bg-dark-surface dark:hover:border-dark-outline-strong"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 flex-1 items-start gap-2.5">
                        <span
                          className={`mt-0.5 shrink-0 font-mono text-mono-sm tabular-nums ${
                            isSelected
                              ? "text-light-on-primary-soft dark:text-dark-on-primary-soft"
                              : "text-light-on-surface-muted dark:text-dark-on-surface-muted"
                          }`}
                        >
                          #{idx + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="truncate font-title text-title-sm text-light-on-surface dark:text-dark-on-surface">
                              {item.company_name}
                            </h3>
                            {item.is_starred && (
                              <Star className="h-3.5 w-3.5 shrink-0 fill-light-amber text-light-amber dark:fill-dark-amber dark:text-dark-amber" />
                            )}
                            <span
                              className={`shrink-0 rounded-full border px-2 py-0.5 font-label text-[11px] ${getProfileBadgeStyle(
                                item.profile_category
                              )}`}
                            >
                              {item.profile_category}
                            </span>
                          </div>
                          <p className="mt-0.5 truncate font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                            {item.role}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {isScored ? (
                          <>
                            <span
                              className={`hidden font-mono text-mono-sm tabular-nums sm:inline ${
                                isSelected
                                  ? "text-light-on-primary-soft dark:text-dark-on-primary-soft"
                                  : "text-light-on-surface-muted dark:text-dark-on-surface-muted"
                              }`}
                            >
                              {item.matched_count}/{item.total_required} hit
                            </span>
                            <span
                              className={`rounded-full px-2.5 py-0.5 font-mono text-mono-sm tabular-nums ${tone.badge}`}
                            >
                              {item.match_pct}%
                            </span>
                          </>
                        ) : (
                          <span className="rounded-full border border-light-outline bg-light-surface-subtle px-2.5 py-0.5 font-label text-label-sm text-light-on-surface-muted dark:border-dark-outline dark:bg-dark-surface-subtle dark:text-dark-on-surface-muted">
                            Not scored
                          </span>
                        )}
                      </div>
                    </div>

                    {isScored ? (
                      <div className="flex items-center gap-3">
                        <div
                          className={`h-1.5 flex-1 overflow-hidden rounded-full ${
                            isSelected
                              ? "bg-light-surface dark:bg-dark-surface"
                              : "bg-light-surface-subtle dark:bg-dark-surface-subtle"
                          }`}
                        >
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${tone.bar}`}
                            style={{
                              width: `${Math.min(
                                100,
                                Math.max(0, item.match_pct)
                              )}%`,
                            }}
                          />
                        </div>
                        <span className="shrink-0 font-mono text-[11px] text-light-on-surface-muted tabular-nums sm:hidden dark:text-dark-on-surface-muted">
                          {item.matched_count}/{item.total_required} hit
                        </span>
                      </div>
                    ) : (
                      <div className="font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                        No catalog skills extracted for this JD
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </article>

        {/* Right Card: Match Inspector (6 cols) */}
        <article className="flex flex-col gap-5 rounded-card border border-light-outline bg-light-surface p-5 sm:p-6 dark:border-dark-outline dark:bg-dark-surface xl:col-span-6">
          <header className="flex items-center justify-between gap-2 border-b border-light-outline pb-3 dark:border-dark-outline">
            <div className="flex items-center gap-2">
              <FileSearch className="h-4 w-4 text-light-primary dark:text-dark-primary" />
              <h2 className="font-label text-label-md text-light-on-surface-muted dark:text-dark-on-surface-muted">
                Match Inspector
              </h2>
            </div>
            {inspectLoading && (
              <span className="inline-flex items-center gap-1.5 font-label text-label-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-light-primary dark:text-dark-primary" />
                Updating...
              </span>
            )}
          </header>

          {!selectedTarget ? (
            <div className="flex h-64 flex-col items-center justify-center gap-2 text-center">
              <FileSearch className="h-7 w-7 text-light-on-surface-muted dark:text-dark-on-surface-muted" />
              <p className="font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                Select any role from the leaderboard to inspect skill coverage and JD gaps.
              </p>
            </div>
          ) : !inspectResult ? (
            <div className="flex h-64 items-center justify-center gap-2 font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
              <Loader2 className="h-5 w-5 animate-spin text-light-primary dark:text-dark-primary" />
              Calculating match &amp; extracting JD gap context...
            </div>
          ) : (
            (() => {
              const isScored = (inspectResult.total_required || 0) > 0;
              const tone = getMatchTone(inspectResult.match_pct ?? 0);
              return (
                <div className="flex max-h-[620px] flex-col gap-5 overflow-y-auto pr-1">
                  <div>
                    <h3 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                      {inspectResult.company_name}
                      {inspectResult.role ? ` — ${inspectResult.role}` : ""}
                    </h3>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full border px-2.5 py-0.5 font-label text-label-sm ${getProfileBadgeStyle(
                          inspectResult.profile_category
                        )}`}
                      >
                        {inspectResult.profile_category}
                      </span>
                      {inspectResult.sub_profile && (
                        <span className="rounded-full bg-light-primary-soft px-2.5 py-0.5 font-label text-label-sm text-light-on-primary-soft dark:bg-dark-primary-soft dark:text-dark-on-primary-soft">
                          {inspectResult.sub_profile}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Summary Box */}
                  <div className="flex flex-col gap-3 rounded-lg border border-light-outline bg-light-canvas p-5 dark:border-dark-outline dark:bg-dark-canvas">
                    {isScored ? (
                      <>
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="font-mono text-mono-xl text-light-on-surface tabular-nums dark:text-dark-on-surface">
                            {inspectResult.match_pct}%
                          </span>
                          <span className="font-mono text-mono-md text-light-on-surface-muted tabular-nums dark:text-dark-on-surface-muted">
                            {inspectResult.matched_skills.length} of{" "}
                            {inspectResult.total_required} skills
                          </span>
                        </div>
                        <div className="h-2.5 w-full overflow-hidden rounded-full bg-light-surface-subtle dark:bg-dark-surface-subtle">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${tone.bar}`}
                            style={{
                              width: `${Math.min(
                                100,
                                Math.max(0, inspectResult.match_pct)
                              )}%`,
                            }}
                          />
                        </div>
                      </>
                    ) : (
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                          No catalog skills were extracted for this JD.
                        </span>
                        <span className="rounded-full border border-light-outline bg-light-surface-subtle px-2.5 py-0.5 font-label text-label-sm text-light-on-surface-muted dark:border-dark-outline dark:bg-dark-surface-subtle dark:text-dark-on-surface-muted">
                          Not scored
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Satisfied Skills */}
                  <div className="flex flex-col gap-2">
                    <h4 className="inline-flex items-center gap-1.5 font-title text-title-sm text-light-on-surface dark:text-dark-on-surface">
                      <CheckCircle2 className="h-4 w-4 text-light-emerald dark:text-dark-emerald" />
                      Satisfied Skills ({inspectResult.matched_skills.length})
                    </h4>
                    {inspectResult.matched_skills.length === 0 ? (
                      <p className="font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                        None of the detected skills in this JD match your saved skills yet.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {inspectResult.matched_skills.map((sk) => (
                          <span
                            key={sk}
                            className="rounded-full bg-light-emerald-soft px-3 py-1 font-mono text-label-md text-light-on-emerald-soft dark:bg-dark-emerald-soft dark:text-dark-on-emerald-soft"
                          >
                            {sk}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Missing / Gap Skills */}
                  <div className="flex flex-col gap-2">
                    <h4 className="inline-flex items-center gap-1.5 font-title text-title-sm text-light-on-surface dark:text-dark-on-surface">
                      <XCircle className="h-4 w-4 text-light-amber dark:text-dark-amber" />
                      Missing / Gap Skills ({inspectResult.missing_skills.length})
                    </h4>
                    {inspectResult.missing_skills.length === 0 ? (
                      <div className="rounded-lg bg-light-emerald-soft px-3.5 py-2.5 font-body text-body-sm text-light-on-emerald-soft dark:bg-dark-emerald-soft dark:text-dark-on-emerald-soft">
                        {isScored
                          ? "100% coverage \u2014 you match every detected skill in this JD!"
                          : "No specific catalog skills were extracted for this JD."}
                      </div>
                    ) : (
                      <div className="flex flex-col gap-2">
                        {inspectResult.missing_skills.map((sk) => {
                          const snippet = inspectResult.gap_snippets?.[sk] || "";
                          const isExpanded = Boolean(expandedGaps[sk]);
                          const isQueued = queuedSkillSet.has(sk.toLowerCase());
                          return (
                            <div
                              key={sk}
                              className="overflow-hidden rounded-lg border border-light-outline dark:border-dark-outline"
                            >
                              <div className="flex w-full items-center justify-between gap-2 bg-light-amber-soft/50 px-4 py-2.5 transition-colors duration-100 hover:bg-light-amber-soft dark:bg-dark-amber-soft/40 dark:hover:bg-dark-amber-soft/65">
                                <button
                                  type="button"
                                  aria-expanded={isExpanded}
                                  onClick={() => toggleGapExpand(sk)}
                                  className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 text-left"
                                >
                                  <div className="flex min-w-0 items-center gap-2">
                                    <span className="shrink-0 rounded-full bg-light-danger-soft px-2.5 py-0.5 font-mono text-label-sm text-light-on-danger-soft dark:bg-dark-danger-soft dark:text-dark-on-danger-soft">
                                      {sk}
                                    </span>
                                    <span className="truncate font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                                      Missing from your {knownSkills.length} saved skills
                                    </span>
                                  </div>
                                  <span className="inline-flex shrink-0 items-center gap-1 font-label text-label-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                                    {snippet ? "JD Context" : "No snippet"}
                                    {snippet &&
                                      (isExpanded ? (
                                        <ChevronDown className="h-4 w-4" />
                                      ) : (
                                        <ChevronRight className="h-4 w-4" />
                                      ))}
                                  </span>
                                </button>
                                {onQueueSkill && (
                                  <button
                                    type="button"
                                    disabled={isQueued}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (!isQueued) {
                                        onQueueSkill({
                                          skill_name: sk,
                                          role_tag: inspectResult.profile_category || "General",
                                          source_proforma_id:
                                            selectedTarget?.source === "ras"
                                              ? selectedTarget.id
                                              : null,
                                        });
                                      }
                                    }}
                                    className={`shrink-0 rounded-full px-2.5 py-0.5 font-label text-label-sm transition-colors ${
                                      isQueued
                                        ? "border border-light-outline bg-light-surface-subtle text-light-on-surface-muted dark:border-dark-outline dark:bg-dark-surface-subtle dark:text-dark-on-surface-muted"
                                        : "cursor-pointer bg-light-primary-soft text-light-on-primary-soft hover:opacity-85 dark:bg-dark-primary-soft dark:text-dark-on-primary-soft"
                                    }`}
                                  >
                                    {isQueued ? "Queued" : "+ Learn"}
                                  </button>
                                )}
                              </div>

                              {isExpanded && snippet && (
                                <div className="flex flex-col gap-1 border-t border-light-outline bg-light-surface p-4 dark:border-dark-outline dark:bg-dark-surface">
                                  <span className="font-label text-label-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                                    JD Context
                                  </span>
                                  <blockquote className="border-l-2 border-light-amber pl-3 font-body text-body-sm text-light-on-surface dark:border-dark-amber dark:text-dark-on-surface">
                                    &ldquo;{snippet}&rdquo;
                                  </blockquote>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()
          )}
        </article>
      </section>
    </div>
  );
}