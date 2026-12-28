import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ClipboardCopy,
  RotateCcw,
  X,
} from "lucide-react";

const SCOPE_OPTIONS = [
  { id: "to_learn", label: "To Learn" },
  { id: "current", label: "Current Skills" },
  { id: "combined", label: "Combined" },
];

const FORMAT_OPTIONS = [
  { id: "markdown", label: "Markdown (Obsidian)" },
  { id: "csv", label: "Comma-separated (Resume)" },
  { id: "bullets", label: "Plain Bullets" },
];

function formatDemand(item) {
  const cos = item?.asked_by_count ?? 0;
  const stars = item?.starred_demand_count ?? 0;
  return `${cos} cos · ${stars}★`;
}

function sortGroupItems(items) {
  return [...items].sort(
    (a, b) =>
      (a?.sort_order ?? 0) - (b?.sort_order ?? 0) || (a?.id ?? 0) - (b?.id ?? 0)
  );
}

export default function CopySkillsModal({
  isOpen,
  onClose,
  initialScope = "combined",
  learningQueueItems = [],
  knownSkills = [],
  skillCategories = null,
}) {
  const textareaRef = useRef(null);

  const [scope, setScope] = useState(initialScope);
  const [format, setFormat] = useState("markdown");
  const [selectedTags, setSelectedTags] = useState([]); // empty => All
  const [excludeDone, setExcludeDone] = useState(true);
  const [includeDemand, setIncludeDemand] = useState(false);
  const [includeNotes, setIncludeNotes] = useState(false);
  const [deduplicate, setDeduplicate] = useState(true);

  const [previewText, setPreviewText] = useState("");
  const [manuallyEdited, setManuallyEdited] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFallbackNotice, setCopyFallbackNotice] = useState("");

  useEffect(() => {
    if (isOpen) {
      setScope(initialScope || "combined");
      setCopied(false);
      setCopyFallbackNotice("");
      setManuallyEdited(false);
      if (initialScope === "to_learn") {
        setExcludeDone(true);
      }
    }
  }, [isOpen, initialScope]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  const availableTags = useMemo(() => {
    const counts = new Map();
    (learningQueueItems || []).forEach((it) => {
      const tag = (it?.role_tag || "General").trim() || "General";
      counts.set(tag, (counts.get(tag) || 0) + 1);
    });
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [learningQueueItems]);

  const filteredQueueGroups = useMemo(() => {
    const tagSet = new Set(selectedTags);
    const items = (learningQueueItems || []).filter((it) => {
      if (!it?.skill_name) return false;
      if (excludeDone && it.status === "done") return false;
      const tag = (it.role_tag || "General").trim() || "General";
      if (tagSet.size > 0 && !tagSet.has(tag)) return false;
      return true;
    });

    const groups = new Map();
    items.forEach((it) => {
      const tag = (it.role_tag || "General").trim() || "General";
      if (!groups.has(tag)) groups.set(tag, []);
      groups.get(tag).push(it);
    });

    return Array.from(groups.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([tag, arr]) => [tag, sortGroupItems(arr)]);
  }, [learningQueueItems, selectedTags, excludeDone]);

  const { formattedOutput, totalSkillCount } = useMemo(() => {
    const cleanKnown = Array.from(
      new Set((knownSkills || []).map((s) => String(s || "").trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));

    const knownLowerSet = new Set(cleanKnown.map((s) => s.toLowerCase()));

    const dedupCurrentList = (list) => {
      if (!deduplicate) return list;
      const seen = new Set();
      return list.filter((s) => {
        const key = s.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    };

    const currentList = dedupCurrentList(cleanKnown);

    const seenInQueue = new Set();
    const queueGroups = filteredQueueGroups
      .map(([tag, items]) => {
        const filtered = items.filter((it) => {
          const nameKey = it.skill_name.trim().toLowerCase();
          if (deduplicate) {
            if (scope === "combined" && knownLowerSet.has(nameKey)) return false;
            if (seenInQueue.has(nameKey)) return false;
            seenInQueue.add(nameKey);
          }
          return true;
        });
        return [tag, filtered];
      })
      .filter(([, items]) => items.length > 0);

    const flatQueueItems = queueGroups.flatMap(([, items]) => items);

    const formatQueueItemText = (it) => {
      const parts = [it.skill_name.trim()];
      if (includeDemand) parts.push(`(${formatDemand(it)})`);
      let line = parts.join(" ");
      if (includeNotes && it.notes && it.notes.trim()) {
        line += ` — ${it.notes.trim().replace(/\s+/g, " ")}`;
      }
      return line;
    };

    const buildCurrentSection = (asFormat) => {
      if (currentList.length === 0) return "";
      if (skillCategories && typeof skillCategories === "object") {
        const catEntries = Object.entries(skillCategories).filter(
          ([, arr]) => Array.isArray(arr) && arr.length > 0
        );
        if (catEntries.length > 0) {
          if (asFormat === "csv") {
            return catEntries
              .map(([cat, arr]) => `${cat}: ${dedupCurrentList(arr).join(", ")}`)
              .join("\n");
          }
          return catEntries
            .map(([cat, arr]) => {
              const items = dedupCurrentList(arr);
              const prefix = asFormat === "markdown" ? `### ${cat}\n` : `${cat}:\n`;
              return (
                prefix + items.map((s) => `- ${s}`).join("\n")
              );
            })
            .join("\n\n");
        }
      }
      if (asFormat === "csv") return currentList.join(", ");
      return currentList.map((s) => `- ${s}`).join("\n");
    };

    const buildQueueSection = (asFormat) => {
      if (queueGroups.length === 0) return "";
      if (asFormat === "csv") {
        return flatQueueItems.map((it) => it.skill_name.trim()).join(", ");
      }
      if (asFormat === "markdown") {
        return queueGroups
          .map(([tag, items]) => {
            const lines = items.map((it) => {
              const box = it.status === "done" ? "[x]" : "[ ]";
              return `- ${box} ${formatQueueItemText(it)}`;
            });
            return `### ${tag}\n${lines.join("\n")}`;
          })
          .join("\n\n");
      }
      // bullets
      return queueGroups
        .map(([tag, items]) => {
          const lines = items.map((it) => `- ${formatQueueItemText(it)}`);
          return `${tag}:\n${lines.join("\n")}`;
        })
        .join("\n\n");
    };

    if (scope === "to_learn") {
      const body = buildQueueSection(format);
      if (format === "markdown" && body) {
        return {
          formattedOutput: `## To Learn\n\n${body}\n`,
          totalSkillCount: flatQueueItems.length,
        };
      }
      return {
        formattedOutput: body,
        totalSkillCount: flatQueueItems.length,
      };
    }

    if (scope === "current") {
      const body = buildCurrentSection(format);
      if (format === "markdown" && body) {
        return {
          formattedOutput: `## Current Skills\n\n${body}\n`,
          totalSkillCount: currentList.length,
        };
      }
      return {
        formattedOutput: body,
        totalSkillCount: currentList.length,
      };
    }

    // combined
    if (format === "csv") {
      const curCsv = currentList.join(", ");
      const learnCsv = flatQueueItems.map((it) => it.skill_name.trim()).join(", ");
      const lines = [
        `Current: ${curCsv}`,
        `To Learn: ${learnCsv}`,
      ];
      return {
        formattedOutput: lines.join("\n"),
        totalSkillCount: currentList.length + flatQueueItems.length,
      };
    }

    const parts = [];
    const curSec = buildCurrentSection(format);
    const learnSec = buildQueueSection(format);
    if (format === "markdown") {
      if (curSec) parts.push(`## Current Skills\n\n${curSec}`);
      if (learnSec) parts.push(`## To Learn\n\n${learnSec}`);
    } else {
      if (curSec) parts.push(`Current Skills\n${curSec}`);
      if (learnSec) parts.push(`To Learn\n${learnSec}`);
    }
    return {
      formattedOutput: parts.length > 0 ? `${parts.join("\n\n")}\n` : "",
      totalSkillCount: currentList.length + flatQueueItems.length,
    };
  }, [
    scope,
    format,
    knownSkills,
    skillCategories,
    filteredQueueGroups,
    includeDemand,
    includeNotes,
    deduplicate,
  ]);

  useEffect(() => {
    if (!manuallyEdited) {
      setPreviewText(formattedOutput);
    }
  }, [formattedOutput, manuallyEdited]);

  if (!isOpen) return null;

  const toggleTag = (tag) => {
    setManuallyEdited(false);
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleControlChange = (fn) => {
    setManuallyEdited(false);
    setCopied(false);
    setCopyFallbackNotice("");
    fn();
  };

  const handleCopy = async () => {
    setCopyFallbackNotice("");
    try {
      await navigator.clipboard.writeText(previewText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.select();
        try {
          const ok = document.execCommand("copy");
          if (ok) {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
            return;
          }
        } catch {
          // ignore
        }
      }
      setCopyFallbackNotice("Clipboard unavailable — preview selected for Ctrl+C.");
    }
  };

  const showQueueControls = scope === "to_learn" || scope === "combined";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-light-ink-navy/45 dark:bg-black/70 backdrop-blur-[2px] p-4 overflow-y-auto"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="copy-skills-modal-title"
    >
      <div
        className="flex max-h-[90vh] w-full max-w-[720px] flex-col overflow-hidden rounded-[12px] border border-light-outline dark:border-dark-outline-strong bg-light-surface dark:bg-dark-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-light-outline dark:border-dark-outline px-6 py-4">
          <div>
            <h2
              id="copy-skills-modal-title"
              className="font-headline text-[17px] font-semibold tracking-tight text-light-on-surface dark:text-dark-on-surface"
            >
              Copy Skills
            </h2>
            <p className="mt-0.5 text-[12px] text-light-on-surface-muted dark:text-dark-on-surface-muted">
              Format your Learning Queue and Current Skills for Obsidian, resumes, or plain lists.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Copy Skills modal"
            className="rounded-lg p-1.5 text-light-on-surface-muted dark:text-dark-on-surface-muted transition-colors hover:bg-light-surface-subtle dark:hover:bg-dark-surface-subtle hover:text-light-on-surface dark:hover:text-dark-on-surface cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* Body */}
        <div className="flex-1 min-h-0 space-y-4 overflow-y-auto px-6 py-5">
          {/* Scope & Format */}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-light-on-surface-muted dark:text-dark-on-surface-muted">
                Scope
              </div>
              <div className="grid grid-cols-3 rounded-lg border border-light-outline dark:border-dark-outline bg-light-surface-subtle dark:bg-dark-canvas p-0.5">
                {SCOPE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleControlChange(() => setScope(opt.id))}
                    className={`rounded-md px-2 py-1.5 text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      scope === opt.id
                        ? "bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface shadow-sm"
                        : "text-light-on-surface-muted dark:text-dark-on-surface-muted hover:text-light-on-surface dark:hover:text-dark-on-surface"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-light-on-surface-muted dark:text-dark-on-surface-muted">
                Format
              </div>
              <select
                aria-label="Output format"
                value={format}
                onChange={(e) =>
                  handleControlChange(() => setFormat(e.target.value))
                }
                className="w-full rounded-lg border border-light-outline dark:border-dark-outline bg-light-canvas dark:bg-dark-canvas px-3 py-[7px] text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface outline-none focus:border-light-primary dark:focus:border-dark-primary cursor-pointer"
              >
                {FORMAT_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Role Tag Filter Pills */}
          {showQueueControls && availableTags.length > 0 && (
            <div>
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-light-on-surface-muted dark:text-dark-on-surface-muted">
                Role Tags (Learning Queue)
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => handleControlChange(() => setSelectedTags([]))}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                    selectedTags.length === 0
                      ? "bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary"
                      : "border border-light-outline dark:border-dark-outline bg-light-surface-subtle dark:bg-dark-canvas text-light-on-surface-muted dark:text-dark-on-surface-muted hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  }`}
                >
                  All
                </button>
                {availableTags.map(([tag, cnt]) => {
                  const active = selectedTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleTag(tag)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer tabular-nums ${
                        active
                          ? "bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary"
                          : "border border-light-outline dark:border-dark-outline bg-light-surface-subtle dark:bg-dark-canvas text-light-on-surface-muted dark:text-dark-on-surface-muted hover:text-light-on-surface dark:hover:text-dark-on-surface"
                      }`}
                    >
                      {tag} ({cnt})
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Option Toggles */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg border border-light-outline dark:border-dark-outline bg-light-canvas dark:bg-dark-canvas px-3.5 py-2.5 text-[12px]">
            {showQueueControls && (
              <>
                <label className="inline-flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={excludeDone}
                    onChange={(e) =>
                      handleControlChange(() => setExcludeDone(e.target.checked))
                    }
                    className="h-3.5 w-3.5 accent-light-primary dark:accent-dark-primary rounded cursor-pointer"
                  />
                  <span>Exclude Done</span>
                </label>

                <label className="inline-flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={includeDemand}
                    disabled={format === "csv"}
                    onChange={(e) =>
                      handleControlChange(() => setIncludeDemand(e.target.checked))
                    }
                    className="h-3.5 w-3.5 accent-light-primary dark:accent-dark-primary rounded cursor-pointer disabled:opacity-40"
                  />
                  <span className={format === "csv" ? "opacity-45" : ""}>
                    Include demand counts
                  </span>
                </label>

                <label className="inline-flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={includeNotes}
                    disabled={format === "csv"}
                    onChange={(e) =>
                      handleControlChange(() => setIncludeNotes(e.target.checked))
                    }
                    className="h-3.5 w-3.5 accent-light-primary dark:accent-dark-primary rounded cursor-pointer disabled:opacity-40"
                  />
                  <span className={format === "csv" ? "opacity-45" : ""}>
                    Include notes
                  </span>
                </label>
              </>
            )}

            <label className="inline-flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface cursor-pointer select-none">
              <input
                type="checkbox"
                checked={deduplicate}
                onChange={(e) =>
                  handleControlChange(() => setDeduplicate(e.target.checked))
                }
                className="h-3.5 w-3.5 accent-light-primary dark:accent-dark-primary rounded cursor-pointer"
              />
              <span>Deduplicate</span>
            </label>
          </div>

          {/* Live Editable Preview */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="copy-skills-preview"
                className="text-[11px] font-semibold uppercase tracking-wider text-light-on-surface-muted dark:text-dark-on-surface-muted"
              >
                Preview (editable)
              </label>
              <div className="flex items-center gap-2">
                {manuallyEdited && (
                  <button
                    type="button"
                    onClick={() => {
                      setManuallyEdited(false);
                      setPreviewText(formattedOutput);
                    }}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-light-primary dark:text-dark-primary hover:bg-light-primary-soft dark:hover:bg-dark-primary-soft cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset
                  </button>
                )}
                <span className="rounded-full border border-light-outline dark:border-dark-outline bg-light-surface-subtle dark:bg-dark-canvas px-2.5 py-0.5 font-mono text-[11px] font-medium text-light-on-surface-muted dark:text-dark-on-surface-muted tabular-nums">
                  {totalSkillCount} skills · {previewText.length} chars
                </span>
              </div>
            </div>

            <textarea
              ref={textareaRef}
              id="copy-skills-preview"
              rows={10}
              value={previewText}
              onChange={(e) => {
                setPreviewText(e.target.value);
                setManuallyEdited(true);
                setCopied(false);
              }}
              placeholder="No skills match the selected scope and filters."
              className="w-full rounded-lg border border-light-outline dark:border-dark-outline bg-light-canvas dark:bg-dark-canvas px-3.5 py-3 font-mono text-[12px] leading-relaxed text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-muted dark:placeholder:text-dark-on-surface-muted outline-none focus:border-light-primary dark:focus:border-dark-primary focus:ring-2 focus:ring-light-primary-soft dark:focus:ring-dark-primary-soft"
            />

            {copyFallbackNotice && (
              <p className="text-[11px] font-medium text-light-amber dark:text-dark-amber">
                {copyFallbackNotice}
              </p>
            )}
          </div>
        </div>

        {/* Footer */}
        <footer className="flex shrink-0 items-center justify-end gap-2.5 border-t border-light-outline dark:border-dark-outline bg-light-canvas dark:bg-dark-canvas px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3.5 py-2 text-[12px] font-medium text-light-on-surface-muted dark:text-dark-on-surface-muted transition-colors hover:bg-light-surface-subtle dark:hover:bg-dark-surface-subtle hover:text-light-on-surface dark:hover:text-dark-on-surface cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            onClick={handleCopy}
            disabled={!previewText.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-light-primary dark:bg-dark-primary px-4 py-2 text-[12px] font-semibold text-light-on-primary dark:text-dark-on-primary transition-opacity hover:opacity-90 disabled:opacity-45 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5" />
                Copied!
              </>
            ) : (
              <>
                <ClipboardCopy className="h-3.5 w-3.5" />
                Copy
              </>
            )}
          </button>
        </footer>
      </div>
    </div>
  );
}
