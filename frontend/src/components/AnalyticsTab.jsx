import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Briefcase,
  CheckCircle2,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { api } from "../api";
import ProfileFilterBar, { getProfileBadgeStyle } from "./ProfileFilterBar";

export default function AnalyticsTab({
  refreshKey,
  initialData = null,
  knownSkills = [],
  queuedSkillSet = new Set(),
  onQueueSkill,
  onExploreSkill,
  onAnalyticsLoaded,
  onEditSkills,
}) {
  const [profile, setProfile] = useState("All");
  const [subProfile, setSubProfile] = useState("All");
  const [data, setData] = useState(initialData);
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState("");

  const fetchSummary = useCallback(
    async (prof = profile, sub = subProfile) => {
      setLoading(true);
      setError("");
      try {
        const res = await api.getAnalytics({ profile: prof, sub_profile: sub });
        setData(res);
        if (onAnalyticsLoaded) onAnalyticsLoaded(res);
      } catch (err) {
        setError(err.message || "Failed to load Market Overview.");
      } finally {
        setLoading(false);
      }
    },
    [profile, subProfile, onAnalyticsLoaded]
  );

  useEffect(() => {
    fetchSummary(profile, subProfile);
  }, [profile, subProfile, refreshKey, fetchSummary]);

  const knownSet = useMemo(() => new Set(knownSkills), [knownSkills]);
  const profileCounts = useMemo(() => data?.profile_counts || [], [data]);
  const topSkills = useMemo(() => {
    const base = data?.top_20_skills || [];
    return base.map((s) => ({
      ...s,
      known: knownSet.has(s.name),
    }));
  }, [data, knownSet]);

  const totalProformas = data?.total_proformas ?? 0;
  const filteredCount = data?.filtered_count ?? 0;

  const readinessPct = useMemo(() => {
    const totalWeight = topSkills.reduce((acc, s) => acc + s.count, 0);
    const knownWeight = topSkills
      .filter((s) => s.known)
      .reduce((acc, s) => acc + s.count, 0);
    return totalWeight ? Math.round((knownWeight / totalWeight) * 100) : 0;
  }, [topSkills]);

  const knownTopCount = useMemo(
    () => topSkills.filter((s) => s.known).length,
    [topSkills]
  );

  const activeFieldCount = useMemo(
    () => profileCounts.filter((p) => (p?.count || 0) > 0).length,
    [profileCounts]
  );

  if (loading && !data) {
    return (
      <div className="flex h-80 flex-col items-center justify-center gap-3 text-light-on-surface-muted dark:text-dark-on-surface-muted">
        <Loader2 className="h-6 w-6 animate-spin text-light-primary dark:text-dark-primary" />
        <p className="font-body text-body-md">Loading Market Overview...</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Profile Filter Bar */}
      <section
        aria-label="Domain profile filters"
        className="flex flex-col gap-3 rounded-card border border-light-outline bg-light-surface p-4 dark:border-dark-outline dark:bg-dark-surface"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
                Market Overview
              </h1>
              <span className="rounded-full border border-light-outline bg-light-surface-subtle px-2.5 py-0.5 font-mono text-mono-sm text-light-on-surface-muted tabular-nums dark:border-dark-outline dark:bg-dark-surface-subtle dark:text-dark-on-surface-muted">
                {filteredCount} / {totalProformas} roles
              </span>
            </div>
            <p className="mt-0.5 font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
              Inspect profile distribution, weighted readiness, and top in-demand skills. Click any row to filter matching roles in JD Explorer.
            </p>
          </div>

          <button
            type="button"
            onClick={() => fetchSummary(profile, subProfile)}
            disabled={loading}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-light-outline bg-light-surface px-3 py-1.5 font-label text-label-lg text-light-on-surface transition-colors duration-100 ease-out hover:border-light-outline-strong hover:bg-light-surface-subtle disabled:opacity-50 dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface dark:hover:border-dark-outline-strong dark:hover:bg-dark-surface-subtle"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        <div className="border-t border-light-outline pt-3 dark:border-dark-outline">
          <ProfileFilterBar
            profile={profile}
            subProfile={subProfile}
            profileCounts={profileCounts}
            onProfileChange={setProfile}
            onSubProfileChange={setSubProfile}
          />
        </div>
      </section>

      {error && (
        <div className="flex items-center gap-2.5 rounded-card border border-light-danger/25 bg-light-danger-soft px-4 py-3 font-body text-body-sm text-light-on-danger-soft dark:border-dark-danger/35 dark:bg-dark-danger-soft dark:text-dark-on-danger-soft">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* 2 KPI Cards */}
      <section
        aria-label="Key market metrics"
        className="grid grid-cols-1 items-stretch gap-4 sm:grid-cols-2"
      >
        <article className="flex h-full flex-col justify-between gap-3 rounded-card border border-light-outline bg-light-surface p-5 dark:border-dark-outline dark:bg-dark-surface">
          <div className="flex items-center justify-between">
            <h2 className="font-label text-label-lg text-light-on-surface-muted dark:text-dark-on-surface-muted">
              Indexed Roles
            </h2>
            <Briefcase
              className="h-[18px] w-[18px] text-light-on-surface-muted dark:text-dark-on-surface-muted"
              aria-hidden="true"
            />
          </div>
          <div className="flex flex-col gap-1">
            <p className="font-mono text-mono-xl text-light-on-surface tabular-nums dark:text-dark-on-surface">
              {filteredCount}
            </p>
            <p className="font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
              {profile !== "All"
                ? `of ${totalProformas} total in ${profile}${
                    subProfile !== "All" ? ` / ${subProfile}` : ""
                  }`
                : `across ${activeFieldCount} fields`}
            </p>
          </div>
        </article>

        <article className="flex h-full flex-col justify-between gap-3 rounded-card border border-light-outline bg-light-surface p-5 dark:border-dark-outline dark:bg-dark-surface">
          <div className="flex items-center justify-between">
            <h2 className="font-label text-label-lg text-light-on-surface-muted dark:text-dark-on-surface-muted">
              Weighted Readiness
            </h2>
            <CheckCircle2
              className="h-[18px] w-[18px] text-light-emerald dark:text-dark-emerald"
              aria-hidden="true"
            />
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-mono text-mono-xl text-light-on-surface tabular-nums dark:text-dark-on-surface">
                {readinessPct}%
              </p>
              {onEditSkills && (
                <button
                  type="button"
                  onClick={onEditSkills}
                  className="inline-flex cursor-pointer items-center gap-1 font-label text-label-md text-light-primary transition-colors duration-100 hover:underline dark:text-dark-primary"
                >
                  Edit My Skills
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-light-surface-subtle dark:bg-dark-surface-subtle">
              <div
                className="h-full rounded-full bg-light-emerald transition-all duration-300 dark:bg-dark-emerald"
                style={{
                  width: `${Math.min(100, Math.max(0, readinessPct))}%`,
                }}
              />
            </div>
            <p className="font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
              Covering{" "}
              <strong className="font-mono font-medium text-light-on-surface tabular-nums dark:text-dark-on-surface">
                {knownTopCount}/{topSkills.length}
              </strong>{" "}
              top skills ({knownSkills.length} saved in My Skills)
            </p>
          </div>
        </article>
      </section>

      {/* Compact Profile Breakdown Cards */}
      {profileCounts.length > 0 && (
        <section
          aria-label="Profile distribution"
          className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8"
        >
          {profileCounts.map((item) => {
            const isActive = profile === item.category;
            const pct = totalProformas
              ? Math.round((item.count / totalProformas) * 100)
              : 0;
            return (
              <button
                key={item.category}
                type="button"
                onClick={() => {
                  if (isActive) {
                    setProfile("All");
                    setSubProfile("All");
                  } else {
                    setProfile(item.category);
                    setSubProfile("All");
                  }
                }}
                className={`cursor-pointer rounded-card border p-3 text-left transition-colors duration-100 ease-out ${
                  isActive
                    ? "border-light-primary bg-light-primary-soft shadow-sm dark:border-dark-primary dark:bg-dark-primary-soft"
                    : "border-light-outline bg-light-surface hover:border-light-outline-strong dark:border-dark-outline dark:bg-dark-surface dark:hover:border-dark-outline-strong"
                }`}
              >
                <span
                  className={`inline-block max-w-full truncate rounded-full border px-2 py-0.5 font-label text-[11px] ${getProfileBadgeStyle(
                    item.category
                  )}`}
                >
                  {item.category}
                </span>
                <div className="mt-2.5 flex items-baseline justify-between gap-1">
                  <span className="font-mono text-lg font-semibold text-light-on-surface tabular-nums dark:text-dark-on-surface">
                    {item.count}
                  </span>
                  <span className="font-mono text-mono-sm text-light-on-surface-muted tabular-nums dark:text-dark-on-surface-muted">
                    {pct}%
                  </span>
                </div>
              </button>
            );
          })}
        </section>
      )}

      {/* Top 20 In-Demand Skills (HTML Clickable Progress-Bar List) */}
      <section className="grid grid-cols-12">
        <article className="col-span-12 flex flex-col gap-4 rounded-card border border-light-outline bg-light-surface p-5 sm:p-6 dark:border-dark-outline dark:bg-dark-surface">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-light-outline pb-3 dark:border-dark-outline">
            <div>
              <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                Top 20 In-Demand Skills
                {profile !== "All" ? ` · ${profile}` : ""}
                {subProfile !== "All" ? ` / ${subProfile}` : ""}
              </h2>
              <p className="font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                Click any skill row to filter matching roles in JD Explorer.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="hidden items-center gap-3 font-label text-label-sm text-light-on-surface-muted sm:flex dark:text-dark-on-surface-muted">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-light-emerald dark:bg-dark-emerald" />
                  Known
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-light-outline-strong dark:bg-dark-outline-strong" />
                  Missing
                </span>
              </div>
              <span className="font-mono text-mono-sm text-light-on-surface-muted tabular-nums dark:text-dark-on-surface-muted">
                n = {filteredCount} JDs
              </span>
            </div>
          </header>

          {topSkills.length === 0 ? (
            <div className="flex h-48 items-center justify-center rounded-lg border border-dashed border-light-outline font-body text-body-sm text-light-on-surface-muted dark:border-dark-outline dark:text-dark-on-surface-muted">
              No extracted skills found for this filter.
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {topSkills.map((entry) => {
                const barPct = Math.min(100, Math.max(0, Number(entry.pct) || 0));
                return (
                  <button
                    key={entry.name}
                    type="button"
                    onClick={() => {
                      if (onExploreSkill) {
                        onExploreSkill({
                          skill: entry.name,
                          profile,
                          subProfile,
                        });
                      }
                    }}
                    className="grid w-full cursor-pointer grid-cols-12 items-center gap-3 rounded-md px-3 py-2 text-left transition-colors duration-100 ease-out hover:bg-light-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:hover:bg-dark-surface-subtle dark:focus-visible:ring-dark-primary"
                  >
                    <span className="col-span-5 truncate font-label text-label-lg text-light-on-surface sm:col-span-3 dark:text-dark-on-surface">
                      {entry.name}
                    </span>

                    <div className="col-span-4 h-2 overflow-hidden rounded-full bg-light-surface-subtle sm:col-span-5 dark:bg-dark-surface-subtle">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          entry.known
                            ? "bg-light-emerald dark:bg-dark-emerald"
                            : "bg-light-outline-strong dark:bg-dark-outline-strong"
                        }`}
                        style={{ width: `${barPct}%` }}
                      />
                    </div>

                    <div className="col-span-3 flex items-center justify-end gap-2 sm:col-span-2">
                      <span className="hidden font-mono text-mono-sm text-light-on-surface-muted tabular-nums md:inline dark:text-dark-on-surface-muted">
                        ({entry.count})
                      </span>
                      <span className="font-mono text-mono-sm text-light-on-surface tabular-nums dark:text-dark-on-surface">
                        {entry.pct}%
                      </span>
                    </div>

                    <div className="hidden justify-end gap-1.5 sm:col-span-2 sm:flex">
                      {entry.known ? (
                        <span className="rounded-full bg-light-emerald-soft px-2.5 py-0.5 font-label text-label-sm text-light-on-emerald-soft dark:bg-dark-emerald-soft dark:text-dark-on-emerald-soft">
                          Known
                        </span>
                      ) : onQueueSkill ? (
                        (() => {
                          const isQueued = queuedSkillSet.has(
                            String(entry.name || "").toLowerCase()
                          );
                          return (
                            <span
                              role="button"
                              tabIndex={isQueued ? -1 : 0}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (!isQueued) {
                                  onQueueSkill({
                                    skill_name: entry.name,
                                    role_tag: profile === "All" ? "General" : profile,
                                  });
                                }
                              }}
                              onKeyDown={(e) => {
                                if (!isQueued && (e.key === "Enter" || e.key === " ")) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  onQueueSkill({
                                    skill_name: entry.name,
                                    role_tag: profile === "All" ? "General" : profile,
                                  });
                                }
                              }}
                              className={`rounded-full px-2.5 py-0.5 font-label text-label-sm transition-colors ${
                                isQueued
                                  ? "border border-light-outline bg-light-surface-subtle text-light-on-surface-muted dark:border-dark-outline dark:bg-dark-surface-subtle dark:text-dark-on-surface-muted"
                                  : "cursor-pointer bg-light-primary-soft text-light-on-primary-soft hover:opacity-85 dark:bg-dark-primary-soft dark:text-dark-on-primary-soft"
                              }`}
                            >
                              {isQueued ? "Queued" : "+ Learn"}
                            </span>
                          );
                        })()
                      ) : (
                        <span className="rounded-full border border-light-outline bg-light-surface-subtle px-2.5 py-0.5 font-label text-label-sm text-light-on-surface-muted dark:border-dark-outline dark:bg-dark-surface-subtle dark:text-dark-on-surface-muted">
                          Missing
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </article>
      </section>
    </div>
  );
}
