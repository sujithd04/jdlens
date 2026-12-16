import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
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
  onKnownSkillsUpdated,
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
    <div className="space-y-5">
      {/* Consolidated Single Skill Editor */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/90 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-semibold tracking-tight text-zinc-100">
                Skill Matcher &amp; My Skills
              </h1>
              <span className="rounded-full border border-zinc-700 bg-zinc-950 px-2 py-0.5 font-mono text-[11px] text-emerald-400 tabular-nums">
                {knownSkills.length} saved
              </span>
            </div>
            <p className="mt-0.5 text-xs text-zinc-400">
              Single source of truth for your skills. Updates Market Overview readiness, leaderboard rankings, and match gaps live.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleLoadSampleResume}
              disabled={extracting}
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-300 transition hover:bg-cyan-500/20 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Load Sample Resume
            </button>
            <button
              type="button"
              onClick={() => setShowResumeBox((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                showResumeBox
                  ? "border-cyan-400/60 bg-zinc-800 text-zinc-100"
                  : "border-zinc-700 bg-zinc-950 text-zinc-200 hover:border-zinc-600"
              }`}
            >
              <ClipboardPaste className="h-3.5 w-3.5 text-orange-400" />
              Paste Technical Skills
            </button>
          </div>
        </div>

        {showResumeBox && (
          <div className="mt-4 rounded-xl border border-zinc-800 bg-zinc-950/80 p-4">
            <div className="mb-3 flex items-start gap-2 rounded-lg border border-amber-500/45 bg-amber-500/12 px-3 py-2 text-xs font-medium text-amber-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <span>
                Only paste the skills under your Technical Skills section for accurate extraction.
              </span>
            </div>

            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-zinc-200">
                Paste Technical Skills Section
              </span>
              {extractMessage && (
                <span className="text-xs text-teal-400">{extractMessage}</span>
              )}
            </div>
            <textarea
              rows={4}
              value={resumeText}
              onChange={(e) => setResumeText(e.target.value)}
              placeholder="Paste your Technical Skills section here (e.g. Languages: C++, Python; Frameworks: React, FastAPI; Tools: Docker, PostgreSQL)..."
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs leading-relaxed text-zinc-100 placeholder-zinc-500 outline-none focus:border-cyan-400"
            />
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-zinc-400">
                Uploaded text is sent to Google Gemini for parsing and is not stored on our servers.
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setResumeText("");
                    setExtractMessage("");
                  }}
                  className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={handleExtractFromResume}
                  disabled={extracting || !resumeText.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-orange-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-orange-400 disabled:opacity-50"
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

        {/* Add Skill Input */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <div className="flex w-full sm:w-auto items-center gap-1.5">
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
              placeholder="Add skill (e.g. Python, Docker, DSA)..."
              className="w-full sm:w-64 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-cyan-400"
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
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-emerald-400/50 hover:text-emerald-300 disabled:opacity-50"
            >
              {addingSkill ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              Add
            </button>
          </div>
        </div>

        {/* Active Skill Chips */}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {knownSkills.length === 0 ? (
            <span className="text-xs text-zinc-400">
              No skills added yet &mdash; type a skill above or click Load Sample Resume to begin matching.
            </span>
          ) : (
            <>
              {knownSkills.map((sk) => (
                <span
                  key={sk}
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/12 px-2.5 py-1 text-xs font-medium text-emerald-300"
                >
                  <span>{sk}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveSkill(sk)}
                    className="rounded-full p-0.5 opacity-75 transition hover:bg-zinc-800 hover:opacity-100"
                    aria-label={`Remove ${sk}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
              <button
                type="button"
                onClick={handleClearAllSkills}
                className="inline-flex items-center gap-1 rounded-full border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs font-medium text-zinc-400 transition hover:border-rose-500/40 hover:text-rose-300"
              >
                Clear All
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Side-by-Side: Ranked Fit Leaderboard + Single-Select Match Inspector */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left: Ranked Fit Leaderboard */}
        <div className="flex flex-col rounded-xl border border-zinc-800 bg-zinc-900/90 p-4 xl:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Trophy className="h-4 w-4 text-amber-400" />
              <h2 className="text-sm font-semibold text-zinc-100">
                Ranked Fit Leaderboard
              </h2>
            </div>

            <div className="flex items-center gap-2.5">
              <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setStarredOnly(false)}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    !starredOnly
                      ? "bg-zinc-800 text-zinc-100"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => setStarredOnly(true)}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                    starredOnly
                      ? "bg-amber-500/20 text-amber-300"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Star
                    className={`h-3 w-3 ${starredOnly ? "fill-amber-400" : ""}`}
                  />
                  Starred
                </button>
              </div>

              <span className="font-mono text-xs text-zinc-400 tabular-nums">
                {rankLoading
                  ? "Ranking..."
                  : `Top ${rankedItems.length} of ${totalConsidered}`}
              </span>
            </div>
          </div>

          <div className="mt-3 border-b border-zinc-800/80 pb-3">
            <ProfileFilterBar
              profile={profile}
              subProfile={subProfile}
              profileCounts={profileCounts}
              onProfileChange={setProfile}
              onSubProfileChange={setSubProfile}
              compact
            />
          </div>

          <div className="mt-3 max-h-[620px] flex-1 space-y-2 overflow-y-auto pr-1">
            {rankLoading && rankedItems.length === 0 ? (
              <div className="flex h-48 items-center justify-center gap-2 text-xs text-zinc-400">
                <Loader2 className="h-4 w-4 animate-spin text-teal-400" />
                Ranking JDs against your skills...
              </div>
            ) : rankedItems.length === 0 ? (
              <div className="py-12 text-center text-xs text-zinc-400">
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
                    className={`w-full rounded-xl border p-3 text-left transition ${
                      isSelected
                        ? "border-cyan-400/70 bg-zinc-900 ring-1 ring-cyan-400/20"
                        : "border-zinc-800 bg-zinc-950/60 hover:border-zinc-700 hover:bg-zinc-900"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
                            #{idx + 1}
                          </span>
                          <span className="truncate text-sm font-semibold text-zinc-100">
                            {item.company_name}
                          </span>
                          {item.is_starred && (
                            <Star className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-400" />
                          )}
                          <span
                            className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium ${getProfileBadgeStyle(
                              item.profile_category
                            )}`}
                          >
                            {item.profile_category}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-zinc-300">
                          {item.role}
                        </p>
                      </div>

                      {isScored ? (
                        <span
                          className={`shrink-0 rounded-md border px-2 py-0.5 font-mono text-xs font-bold tabular-nums ${tone.badge}`}
                        >
                          {item.match_pct}%
                        </span>
                      ) : (
                        <span className="shrink-0 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-[11px] font-medium text-zinc-400">
                          Not scored
                        </span>
                      )}
                    </div>

                    {isScored ? (
                      <div className="mt-2.5 flex items-center gap-3">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-800">
                          <div
                            className={`h-full rounded-full transition-all ${tone.bar}`}
                            style={{
                              width: `${Math.min(100, Math.max(0, item.match_pct))}%`,
                            }}
                          />
                        </div>
                        <span className="shrink-0 font-mono text-[11px] text-zinc-400 tabular-nums">
                          <span className="text-emerald-400">
                            {item.matched_count}
                          </span>
                          /{item.total_required} hit &middot;{" "}
                          <span className="text-rose-400">
                            {item.missing_count} gap
                          </span>
                        </span>
                      </div>
                    ) : (
                      <div className="mt-2 text-[11px] text-zinc-500">
                        No catalog skills extracted for this JD
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Single-Select Match Inspector */}
        <div className="flex flex-col rounded-xl border border-zinc-800 bg-zinc-900/90 p-5 xl:col-span-6">
          <div className="flex items-center justify-between gap-2 border-b border-zinc-800/80 pb-3">
            <div className="flex items-center gap-2">
              <FileSearch className="h-4 w-4 text-emerald-400" />
              <h2 className="text-sm font-semibold text-zinc-100">
                Match Inspector
              </h2>
            </div>
            {inspectLoading && (
              <span className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-400" />
                Updating...
              </span>
            )}
          </div>

          {!selectedTarget ? (
            <div className="flex h-64 flex-col items-center justify-center gap-2 text-center text-xs text-zinc-400">
              <FileSearch className="h-7 w-7 text-zinc-700" />
              <p>Select any role from the leaderboard to inspect skill coverage and JD gaps.</p>
            </div>
          ) : !inspectResult ? (
            <div className="flex h-64 items-center justify-center gap-2 text-xs text-zinc-400">
              <Loader2 className="h-5 w-5 animate-spin text-teal-400" />
              Calculating match &amp; extracting JD gap context...
            </div>
          ) : (
            (() => {
              const isScored = (inspectResult.total_required || 0) > 0;
              const tone = getMatchTone(inspectResult.match_pct ?? 0);
              return (
                <div className="mt-4 max-h-[620px] space-y-5 overflow-y-auto pr-1">
                  <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <h3 className="text-base font-semibold text-zinc-100">
                          {inspectResult.company_name}
                        </h3>
                        <p className="text-xs text-zinc-300">
                          {inspectResult.role}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded border px-2 py-0.5 text-[10px] font-medium ${getProfileBadgeStyle(
                              inspectResult.profile_category
                            )}`}
                          >
                            {inspectResult.profile_category}
                          </span>
                          {inspectResult.sub_profile && (
                            <span className="rounded border border-orange-500/35 bg-orange-500/12 px-2 py-0.5 text-[10px] font-medium text-orange-300">
                              {inspectResult.sub_profile}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="shrink-0 text-right">
                        {isScored ? (
                          <>
                            <div
                              className={`font-mono text-2xl font-bold tabular-nums ${tone.text}`}
                            >
                              {inspectResult.match_pct}%
                            </div>
                            <div className="text-[11px] text-zinc-400">
                              {inspectResult.matched_skills.length} of{" "}
                              {inspectResult.total_required} skills
                            </div>
                          </>
                        ) : (
                          <div className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 font-mono text-xs font-medium text-zinc-400">
                            Not scored
                          </div>
                        )}
                      </div>
                    </div>

                    {isScored && (
                      <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-zinc-800">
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
                    )}
                  </div>

                  {/* Satisfied Skills */}
                  <div>
                    <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Satisfied Skills ({inspectResult.matched_skills.length})
                    </div>
                    {inspectResult.matched_skills.length === 0 ? (
                      <p className="text-xs text-zinc-400">
                        None of the detected skills in this JD match your saved skills yet.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {inspectResult.matched_skills.map((sk) => (
                          <span
                            key={sk}
                            className="rounded-md border border-emerald-500/40 bg-emerald-500/12 px-2 py-0.5 text-xs font-medium text-emerald-300"
                          >
                            {sk}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Missing / Gap Skills */}
                  <div>
                    <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-rose-400">
                      <XCircle className="h-3.5 w-3.5" />
                      Missing / Gap Skills ({inspectResult.missing_skills.length})
                    </div>
                    {inspectResult.missing_skills.length === 0 ? (
                      <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                        {isScored
                          ? "100% coverage \u2014 you match every detected skill in this JD!"
                          : "No specific catalog skills were extracted for this JD."}
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {inspectResult.missing_skills.map((sk) => {
                          const snippet = inspectResult.gap_snippets?.[sk] || "";
                          const isExpanded = Boolean(expandedGaps[sk]);
                          return (
                            <div
                              key={sk}
                              className="rounded-lg border border-rose-500/25 bg-zinc-950/75"
                            >
                              <button
                                type="button"
                                onClick={() => toggleGapExpand(sk)}
                                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
                              >
                                <span className="rounded border border-rose-500/35 bg-rose-500/12 px-2 py-0.5 text-xs font-medium text-rose-300">
                                  {sk}
                                </span>
                                <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400">
                                  {snippet ? "JD Context" : "No snippet"}
                                  {snippet &&
                                    (isExpanded ? (
                                      <ChevronDown className="h-3.5 w-3.5" />
                                    ) : (
                                      <ChevronRight className="h-3.5 w-3.5" />
                                    ))}
                                </span>
                              </button>

                              {isExpanded && snippet && (
                                <div className="border-t border-zinc-800/80 px-3 py-2 text-xs leading-relaxed text-zinc-300">
                                  &ldquo;{snippet}&rdquo;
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
        </div>
      </div>
    </div>
  );
}