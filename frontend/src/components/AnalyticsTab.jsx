import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import {
  AlertCircle,
  ArrowRight,
  Loader2,
  RefreshCw,
  Target,
} from "lucide-react";
import { api } from "../api";
import ProfileFilterBar, { getProfileBadgeStyle } from "./ProfileFilterBar";

function SkillTooltip({ active, payload }) {
  if (!active || !payload || !payload.length) return null;
  const item = payload[0]?.payload;
  if (!item) return null;
  return (
    <div className="rounded-lg border border-zinc-700 bg-zinc-900/95 px-3 py-2 text-xs shadow-xl backdrop-blur">
      <div className="flex items-center justify-between gap-4">
        <span className="font-semibold text-zinc-100">{item.name}</span>
        <span
          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
            item.known
              ? "bg-emerald-500/20 text-emerald-300"
              : "bg-amber-500/20 text-amber-300"
          }`}
        >
          {item.known ? "Known" : "Gap"}
        </span>
      </div>
      <div className="mt-1.5 flex items-center gap-3 text-zinc-400">
        <span>
          Demand:{" "}
          <strong className="font-mono text-zinc-100 tabular-nums">
            {item.count}
          </strong>{" "}
          roles
        </span>
        <span className="font-mono text-orange-400 tabular-nums">
          {item.pct}%
        </span>
      </div>
    </div>
  );
}

export default function AnalyticsTab({
  refreshKey,
  initialData = null,
  knownSkills = [],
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
  const profileCounts = data?.profile_counts || [];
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

  if (loading && !data) {
    return (
      <div className="flex h-80 flex-col items-center justify-center gap-3 text-zinc-400">
        <Loader2 className="h-6 w-6 animate-spin text-teal-400" />
        <p className="text-sm">Loading Market Overview...</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header + Global Filter Bar */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/90 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-lg font-semibold tracking-tight text-zinc-100">
                Market Overview
              </h1>
              <span className="rounded-full border border-zinc-700 bg-zinc-950 px-2.5 py-0.5 font-mono text-[11px] text-zinc-300 tabular-nums">
                {filteredCount} / {totalProformas} roles
              </span>
            </div>
            <p className="mt-0.5 text-xs text-zinc-400">
              Inspect profile distribution, weighted readiness, and top in-demand skills. Click any bar to filter matching proformas.
            </p>
          </div>

          <button
            type="button"
            onClick={() => fetchSummary(profile, subProfile)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        <div className="mt-3.5 border-t border-zinc-800/80 pt-3.5">
          <ProfileFilterBar
            profile={profile}
            subProfile={subProfile}
            profileCounts={profileCounts}
            onProfileChange={setProfile}
            onSubProfileChange={setSubProfile}
          />
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Compact Profile Breakdown Cards */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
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
              className={`group rounded-xl border p-3 text-left transition ${
                isActive
                  ? "border-cyan-400/70 bg-zinc-900 ring-1 ring-cyan-400/20"
                  : "border-zinc-800 bg-zinc-900/70 hover:border-zinc-700 hover:bg-zinc-900"
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span
                  className={`truncate rounded border px-1.5 py-0.5 text-[10px] font-medium ${getProfileBadgeStyle(
                    item.category
                  )}`}
                >
                  {item.category}
                </span>
              </div>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="font-mono text-xl font-bold text-zinc-100 tabular-nums">
                  {item.count}
                </span>
                <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                  {pct}%
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Readiness Summary Strip (Read-Only; Single Skill Editor lives in Skill Matcher) */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/90 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-3 py-1 font-mono text-xs font-semibold text-emerald-400 tabular-nums">
              <Target className="h-3.5 w-3.5" />
              {readinessPct}% Weighted Readiness
            </span>
            <span className="text-xs text-zinc-400">
              You cover{" "}
              <strong className="font-mono text-zinc-100 tabular-nums">
                {knownTopCount}/{topSkills.length}
              </strong>{" "}
              top skills ({knownSkills.length} total saved in My Skills)
            </span>
          </div>

          {onEditSkills && (
            <button
              type="button"
              onClick={onEditSkills}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-cyan-400/60 hover:text-cyan-300"
            >
              Edit My Skills
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-zinc-800">
          <div
            className="h-full rounded-full bg-emerald-400 transition-all duration-300"
            style={{
              width: `${Math.min(100, Math.max(0, readinessPct))}%`,
            }}
          />
        </div>
      </div>

      {/* Top 20 In-Demand Skills Chart */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/90 p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              Top 20 In-Demand Skills
              {profile !== "All" ? ` · ${profile}` : ""}
              {subProfile !== "All" ? ` / ${subProfile}` : ""}
            </h2>
            <p className="text-xs text-zinc-400">
              Click any bar to open matching proformas in Explorer
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-emerald-400" />
              Known
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-amber-400" />
              Missing
            </span>
          </div>
        </div>

        {topSkills.length === 0 ? (
          <div className="flex h-72 items-center justify-center rounded-lg border border-dashed border-zinc-800 text-xs text-zinc-400">
            No extracted skills found for this filter.
          </div>
        ) : (
          <div
            className="w-full"
            style={{ height: Math.max(360, topSkills.length * 28) }}
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={topSkills}
                layout="vertical"
                margin={{ top: 4, right: 24, left: 8, bottom: 4 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="#27272a"
                  horizontal={false}
                />
                <XAxis
                  type="number"
                  allowDecimals={false}
                  tick={{ fill: "#a1a1aa", fontSize: 11 }}
                  axisLine={{ stroke: "#3f3f46" }}
                  tickLine={false}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={155}
                  tick={{ fill: "#e4e4e7", fontSize: 11 }}
                  axisLine={{ stroke: "#3f3f46" }}
                  tickLine={false}
                />
                <Tooltip
                  content={<SkillTooltip />}
                  cursor={{ fill: "rgba(161, 161, 170, 0.06)" }}
                />
                <Bar
                  dataKey="count"
                  radius={[0, 4, 4, 0]}
                  barSize={17}
                  className="cursor-pointer"
                  onClick={(barData) => {
                    const skillName =
                      barData?.name || barData?.payload?.name || "";
                    if (skillName && onExploreSkill) {
                      onExploreSkill({
                        skill: skillName,
                        profile,
                        subProfile,
                      });
                    }
                  }}
                >
                  {topSkills.map((entry) => (
                    <Cell
                      key={entry.name}
                      fill={entry.known ? "#34d399" : "#f59e0b"}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
}