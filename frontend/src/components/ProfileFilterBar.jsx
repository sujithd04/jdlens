import React from "react";

export const PROFILE_CATEGORIES = [
  "All",
  "Software",
  "AI",
  "ML",
  "Data",
  "Quant & Finance",
  "Core Engineering",
  "Product & Consulting",
  "Other",
];

const PROFILE_BADGE_STYLES = {
  Software: "border-emerald-500/35 bg-emerald-500/12 text-emerald-300",
  AI: "border-rose-500/35 bg-rose-500/12 text-rose-300",
  ML: "border-rose-400/35 bg-rose-500/10 text-rose-200",
  Data: "border-amber-500/35 bg-amber-500/12 text-amber-300",
  "Quant & Finance": "border-teal-500/35 bg-teal-500/12 text-teal-300",
  "Core Engineering": "border-orange-500/35 bg-orange-500/12 text-orange-300",
  "Product & Consulting": "border-cyan-500/35 bg-cyan-500/12 text-cyan-300",
  Other: "border-zinc-700 bg-zinc-800/70 text-zinc-300",
};

const PROFILE_PILL_ACTIVE = {
  All: "border-cyan-400/60 bg-zinc-800 text-zinc-100",
  Software: "border-emerald-400/60 bg-emerald-500/15 text-emerald-300",
  AI: "border-rose-400/60 bg-rose-500/15 text-rose-300",
  ML: "border-rose-400/60 bg-rose-500/15 text-rose-200",
  Data: "border-amber-400/60 bg-amber-500/15 text-amber-300",
  "Quant & Finance": "border-teal-400/60 bg-teal-500/15 text-teal-300",
  "Core Engineering": "border-orange-400/60 bg-orange-500/15 text-orange-300",
  "Product & Consulting": "border-cyan-400/60 bg-cyan-500/15 text-cyan-300",
  Other: "border-zinc-400/60 bg-zinc-800 text-zinc-200",
};

export function getProfileBadgeStyle(category) {
  return (
    PROFILE_BADGE_STYLES[category] ||
    "border-zinc-700 bg-zinc-800/70 text-zinc-300"
  );
}

export function getMatchTone(pct) {
  if (pct >= 70) {
    return {
      text: "text-emerald-400",
      bar: "bg-emerald-400",
      badge: "border-emerald-500/35 bg-emerald-500/15 text-emerald-300",
    };
  }
  if (pct >= 40) {
    return {
      text: "text-amber-400",
      bar: "bg-amber-400",
      badge: "border-amber-500/35 bg-amber-500/15 text-amber-300",
    };
  }
  return {
    text: "text-rose-400",
    bar: "bg-rose-400",
    badge: "border-rose-500/35 bg-rose-500/15 text-rose-300",
  };
}

export default function ProfileFilterBar({
  profile = "All",
  subProfile = "All",
  profileCounts = [],
  onProfileChange,
  onSubProfileChange,
  compact = false,
}) {
  const activeCategoryObj = profileCounts.find((p) => p.category === profile);
  const subProfiles = activeCategoryObj?.sub_profiles || [];
  const countLookup = Object.fromEntries(
    profileCounts.map((p) => [p.category, p.count])
  );

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {PROFILE_CATEGORIES.map((cat) => {
          const isActive = profile === cat;
          const cnt = countLookup[cat];
          const label = cat === "All" ? "All Profiles" : cat;
          return (
            <button
              key={cat}
              type="button"
              onClick={() => {
                onProfileChange(cat);
                if (onSubProfileChange) onSubProfileChange("All");
              }}
              className={`inline-flex items-center gap-1.5 rounded-full border transition ${
                compact ? "px-2.5 py-1 text-[11px]" : "px-3 py-1.5 text-xs"
              } font-medium ${
                isActive
                  ? PROFILE_PILL_ACTIVE[cat] || PROFILE_PILL_ACTIVE.All
                  : "border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
              }`}
            >
              <span>{label}</span>
              {cnt != null && cat !== "All" && (
                <span className="font-mono text-[10px] opacity-75 tabular-nums">
                  {cnt}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {profile !== "All" && subProfiles.length > 0 && onSubProfileChange && (
        <select
          aria-label="Sub-profile filter"
          value={subProfile}
          onChange={(e) => onSubProfileChange(e.target.value)}
          className="rounded-lg border border-orange-500/35 bg-zinc-950 px-2.5 py-1.5 text-xs font-medium text-orange-300 outline-none focus:border-cyan-400"
        >
          <option value="All">All {profile} Sub-Profiles</option>
          {subProfiles.map((sp) => (
            <option key={sp.name} value={sp.name}>
              {sp.name} ({sp.count})
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
