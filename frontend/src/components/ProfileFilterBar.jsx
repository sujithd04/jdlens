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
  Software:
    "border-light-emerald/25 bg-light-emerald-soft text-light-on-emerald-soft dark:border-dark-emerald/30 dark:bg-dark-emerald-soft dark:text-dark-on-emerald-soft",
  AI:
    "border-light-primary/25 bg-light-primary-soft text-light-on-primary-soft dark:border-dark-primary/30 dark:bg-dark-primary-soft dark:text-dark-on-primary-soft",
  ML:
    "border-light-primary/25 bg-light-primary-soft text-light-on-primary-soft dark:border-dark-secondary/35 dark:bg-dark-primary-soft dark:text-dark-secondary",
  Data:
    "border-light-amber/25 bg-light-amber-soft text-light-on-amber-soft dark:border-dark-amber/35 dark:bg-dark-amber-soft dark:text-dark-on-amber-soft",
  "Quant & Finance":
    "border-light-outline bg-light-surface-subtle text-light-on-surface dark:border-dark-outline-strong dark:bg-dark-surface-subtle dark:text-dark-on-surface",
  "Core Engineering":
    "border-light-amber/25 bg-light-amber-soft text-light-on-amber-soft dark:border-dark-amber/30 dark:bg-dark-amber-soft/70 dark:text-dark-on-amber-soft",
  "Product & Consulting":
    "border-light-outline bg-light-surface-subtle text-light-on-surface-muted dark:border-dark-outline-strong dark:bg-dark-surface-subtle dark:text-dark-on-surface-muted",
  Other:
    "border-light-outline bg-light-surface-subtle text-light-on-surface-muted dark:border-dark-outline-strong dark:bg-dark-surface-subtle dark:text-dark-on-surface-muted",
};

export function getProfileBadgeStyle(category) {
  return (
    PROFILE_BADGE_STYLES[category] ||
    "border-light-outline bg-light-surface-subtle text-light-on-surface-muted dark:border-dark-outline-strong dark:bg-dark-surface-subtle dark:text-dark-on-surface-muted"
  );
}

export function getMatchTone(pct) {
  if (pct >= 70) {
    return {
      text: "text-light-emerald dark:text-dark-emerald",
      bar: "bg-light-emerald dark:bg-dark-emerald",
      badge:
        "border-transparent bg-light-emerald-soft text-light-on-emerald-soft dark:bg-dark-emerald-soft dark:text-dark-on-emerald-soft",
    };
  }
  if (pct >= 40) {
    return {
      text: "text-light-amber dark:text-dark-amber",
      bar: "bg-light-amber dark:bg-dark-amber",
      badge:
        "border-transparent bg-light-amber-soft text-light-on-amber-soft dark:bg-dark-amber-soft dark:text-dark-on-amber-soft",
    };
  }
  return {
    text: "text-light-danger dark:text-dark-danger",
    bar: "bg-light-danger dark:bg-dark-danger",
    badge:
      "border-transparent bg-light-danger-soft text-light-on-danger-soft dark:bg-dark-danger-soft dark:text-dark-on-danger-soft",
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
  const totalCount = profileCounts.reduce(
    (sum, p) => sum + (Number(p?.count) || 0),
    0
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {PROFILE_CATEGORIES.map((cat) => {
          const isActive = profile === cat;
          const cnt = cat === "All" ? (totalCount || null) : countLookup[cat];
          const label = cat === "All" ? "All" : cat;
          return (
            <button
              key={cat}
              type="button"
              onClick={() => {
                onProfileChange(cat);
                if (onSubProfileChange) onSubProfileChange("All");
              }}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-full font-label tabular-nums transition-colors duration-100 ease-out ${
                compact ? "px-2.5 py-1 text-label-sm" : "px-3 py-1.5 text-label-md"
              } ${
                isActive
                  ? "border border-transparent bg-light-ink-navy text-light-on-ink-navy dark:bg-dark-ink-navy dark:text-dark-on-ink-navy"
                  : "border border-light-outline bg-light-surface-subtle text-light-on-surface-muted hover:text-light-on-surface hover:border-light-outline-strong dark:border-dark-outline dark:bg-dark-surface-subtle dark:text-dark-on-surface-muted dark:hover:text-dark-on-surface dark:hover:border-dark-outline-strong"
              }`}
            >
              <span>{label}</span>
              {cnt != null && (
                <span className="font-mono text-[11px] opacity-80 tabular-nums">
                  ({cnt})
                </span>
              )}
            </button>
          );
        })}
      </div>

      {profile !== "All" && subProfiles.length > 0 && onSubProfileChange && (
        <div className="flex flex-wrap items-center gap-2 border-t border-light-outline pt-2.5 dark:border-dark-outline">
          <span className="mr-1 font-label text-label-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
            Sub-profile:
          </span>
          <button
            type="button"
            onClick={() => onSubProfileChange("All")}
            className={`cursor-pointer rounded-md px-2.5 py-1 font-label text-label-sm transition-colors duration-100 ease-out ${
              subProfile === "All"
                ? "bg-light-primary-soft text-light-on-primary-soft dark:bg-dark-primary-soft dark:text-dark-on-primary-soft"
                : "text-light-on-surface-muted hover:bg-light-surface-subtle hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:bg-dark-surface-subtle dark:hover:text-dark-on-surface"
            }`}
          >
            All Sub-profiles
          </button>
          {subProfiles.map((sp) => {
            const isSubActive = subProfile === sp.name;
            return (
              <button
                key={sp.name}
                type="button"
                onClick={() => onSubProfileChange(sp.name)}
                className={`cursor-pointer rounded-md px-2.5 py-1 font-label text-label-sm tabular-nums transition-colors duration-100 ease-out ${
                  isSubActive
                    ? "bg-light-primary-soft text-light-on-primary-soft dark:bg-dark-primary-soft dark:text-dark-on-primary-soft"
                    : "text-light-on-surface-muted hover:bg-light-surface-subtle hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:bg-dark-surface-subtle dark:hover:text-dark-on-surface"
                }`}
              >
                {sp.name} ({sp.count})
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
