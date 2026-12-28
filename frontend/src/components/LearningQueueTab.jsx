import React, { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  ClipboardCopy,
  GripVertical,
  Loader2,
  Plus,
  Trash2,
} from "lucide-react";

const ROLE_TAG_PRESETS = [
  "Full-Stack",
  "Backend",
  "Frontend",
  "SDE",
  "AI",
  "ML",
  "Data",
  "DevOps / Cloud",
  "Quant / Finance",
  "Core",
  "General",
];

export default function LearningQueueTab({
  items = [],
  loading = false,
  knownSkills = [],
  availableSkills = [],
  onAddItem,
  onUpdateItem,
  onDeleteItem,
  onPromoteItem,
  onReorderItems,
  onOpenCopySkills,
}) {
  const learningQueueItems = items;
  const [skillInput, setSkillInput] = useState("");
  const [roleTagInput, setRoleTagInput] = useState("General");
  const [insertMode, setInsertMode] = useState("bottom");
  const [insertPosNum, setInsertPosNum] = useState("1");
  const [adding, setAdding] = useState(false);

  const [statusFilter, setStatusFilter] = useState("all");
  const [tagFilter, setTagFilter] = useState("all");
  const [notice, setNotice] = useState("");
  const [expandedNotes, setExpandedNotes] = useState({});
  const [notesDraftById, setNotesDraftById] = useState({});
  const [savingNoteId, setSavingNoteId] = useState(null);
  const [draggedId, setDraggedId] = useState(null);

  const allRoleTags = useMemo(() => {
    const set = new Set(ROLE_TAG_PRESETS);
    learningQueueItems.forEach((it) => {
      if (it?.role_tag) set.add(it.role_tag);
    });
    return Array.from(set);
  }, [learningQueueItems]);

  const presentTags = useMemo(() => {
    const counts = new Map();
    learningQueueItems.forEach((it) => {
      const t = it?.role_tag || "General";
      counts.set(t, (counts.get(t) || 0) + 1);
    });
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [learningQueueItems]);

  const groupedSections = useMemo(() => {
    const filtered = learningQueueItems.filter((it) => {
      if (statusFilter !== "all" && it.status !== statusFilter) return false;
      if (tagFilter !== "all" && (it.role_tag || "General") !== tagFilter) return false;
      return true;
    });

    const groups = new Map();
    filtered.forEach((it) => {
      const tag = it.role_tag || "General";
      if (!groups.has(tag)) groups.set(tag, []);
      groups.get(tag).push(it);
    });

    return Array.from(groups.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([tag, items]) => [
        tag,
        [...items].sort(
          (a, b) =>
            (a.sort_order ?? 0) - (b.sort_order ?? 0) || (a.id ?? 0) - (b.id ?? 0)
        ),
      ]);
  }, [learningQueueItems, statusFilter, tagFilter]);

  const handleManualAdd = async (e) => {
    e.preventDefault();
    const cleaned = skillInput.trim();
    if (!cleaned || adding || !onAddItem) return;
    setAdding(true);
    setNotice("");
    try {
      const roleTag = roleTagInput.trim() || "General";
      let position = insertMode;
      if (insertMode === "index") {
        const parsed = parseInt(insertPosNum, 10);
        position = Number.isFinite(parsed) ? Math.max(0, parsed - 1) : "bottom";
      }
      const res = await onAddItem({
        skill_name: cleaned,
        role_tag: roleTag,
        position,
      });
      if (res?.already_exists) {
        setNotice(`"${cleaned}" is already in your learning queue.`);
      }
      setSkillInput("");
    } catch (err) {
      setNotice(err.message || "Failed to add skill.");
    } finally {
      setAdding(false);
    }
  };

  const handleUpdate = async (itemId, patch) => {
    if (!onUpdateItem) return;
    setNotice("");
    try {
      await onUpdateItem(itemId, patch);
    } catch (err) {
      setNotice(err.message || "Failed to update learning item.");
    }
  };

  const handleDelete = async (itemId) => {
    if (!onDeleteItem) return;
    setNotice("");
    try {
      await onDeleteItem(itemId);
    } catch (err) {
      setNotice(err.message || "Failed to delete learning item.");
    }
  };

  const handlePromote = async (item) => {
    if (!onPromoteItem) return;
    setNotice("");
    try {
      const res = await onPromoteItem(item);
      if (res?.added_to_known && res?.canonical_skill) {
        setNotice(`Marked done & added "${res.canonical_skill}" to My Skills.`);
      } else {
        setNotice(
          `Marked "${item.skill_name}" done (added to My Skills if in catalog).`
        );
      }
    } catch (err) {
      setNotice(err.message || "Failed to promote skill.");
    }
  };

  const persistGroupReorder = async (nextItems) => {
    if (!onReorderItems) return;
    const payload = nextItems.map((it) => ({
      id: it.id,
      role_tag: it.role_tag || "General",
      sort_order: it.sort_order ?? 0,
    }));
    try {
      await onReorderItems(payload, nextItems);
    } catch (err) {
      setNotice(err.message || "Failed to save reorder.");
    }
  };

  const buildReorderedList = (itemId, targetTag, targetIndexInTag = null) => {
    const moving = learningQueueItems.find((it) => it.id === itemId);
    if (!moving) return null;

    const remaining = learningQueueItems.filter((it) => it.id !== itemId);
    const byTag = new Map();
    remaining.forEach((it) => {
      const t = it.role_tag || "General";
      if (!byTag.has(t)) byTag.set(t, []);
      byTag.get(t).push(it);
    });

    const targetList = [...(byTag.get(targetTag) || [])].sort(
      (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || (a.id ?? 0) - (b.id ?? 0)
    );
    const idx =
      targetIndexInTag === null
        ? targetList.length
        : Math.max(0, Math.min(targetIndexInTag, targetList.length));
    targetList.splice(idx, 0, { ...moving, role_tag: targetTag });
    byTag.set(targetTag, targetList);

    const flattened = [];
    Array.from(byTag.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .forEach(([tag, arr]) => {
        const sorted =
          tag === targetTag
            ? arr
            : [...arr].sort(
                (a, b) =>
                  (a.sort_order ?? 0) - (b.sort_order ?? 0) || (a.id ?? 0) - (b.id ?? 0)
              );
        sorted.forEach((it, orderIdx) => {
          flattened.push({ ...it, role_tag: tag, sort_order: orderIdx });
        });
      });

    return flattened;
  };

  const handleMoveWithinGroup = (item, delta) => {
    const tag = item.role_tag || "General";
    const group = learningQueueItems
      .filter((it) => (it.role_tag || "General") === tag)
      .sort(
        (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || (a.id ?? 0) - (b.id ?? 0)
      );
    const curIdx = group.findIndex((it) => it.id === item.id);
    if (curIdx === -1) return;
    const nextIdx = curIdx + delta;
    if (nextIdx < 0 || nextIdx >= group.length) return;
    const nextAll = buildReorderedList(item.id, tag, nextIdx);
    if (nextAll) persistGroupReorder(nextAll);
  };

  const handleDropOnItem = (targetItem) => {
    if (!draggedId || draggedId === targetItem.id) {
      setDraggedId(null);
      return;
    }
    const targetTag = targetItem.role_tag || "General";
    const group = learningQueueItems
      .filter((it) => it.id !== draggedId && (it.role_tag || "General") === targetTag)
      .sort(
        (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || (a.id ?? 0) - (b.id ?? 0)
      );
    const targetIdx = group.findIndex((it) => it.id === targetItem.id);
    const nextAll = buildReorderedList(
      draggedId,
      targetTag,
      targetIdx === -1 ? group.length : targetIdx
    );
    setDraggedId(null);
    if (nextAll) persistGroupReorder(nextAll);
  };

  const handleDropOnGroup = (targetTag) => {
    if (!draggedId) return;
    const nextAll = buildReorderedList(draggedId, targetTag, null);
    setDraggedId(null);
    if (nextAll) persistGroupReorder(nextAll);
  };

  return (
    <div className="flex flex-col gap-5">
      <section
        aria-label="Skills Learning Queue"
        className="flex flex-col gap-4 rounded-[12px] border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-light-outline dark:border-dark-outline pb-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="font-headline text-[18px] font-semibold tracking-tight text-light-on-surface dark:text-dark-on-surface">
                Skills Learning Queue
              </h1>
              <span className="rounded-full border border-light-outline dark:border-dark-outline bg-light-surface-subtle dark:bg-dark-canvas px-2 py-0.5 font-mono text-[11px] font-medium text-light-on-surface-muted dark:text-dark-on-surface-muted tabular-nums">
                {learningQueueItems.length} tracked
              </span>
            </div>
            <p className="mt-0.5 text-[13px] text-light-on-surface-muted dark:text-dark-on-surface-muted">
              Group skills by role tag, drag or nudge to prioritize your study order, keep scratch notes, and promote completed skills to My Skills.
            </p>
          </div>

          <button
            type="button"
            onClick={() => onOpenCopySkills && onOpenCopySkills("to_learn")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-light-outline dark:border-dark-outline-strong bg-light-surface-subtle dark:bg-dark-surface-elevated px-3 py-1.5 text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface transition-colors hover:border-light-primary/60 dark:hover:border-dark-primary/60 hover:text-light-primary dark:hover:text-dark-primary cursor-pointer"
          >
            <ClipboardCopy className="h-3.5 w-3.5" />
            Copy Skills
          </button>
        </div>

        {/* Compact Add Skill Composer */}
        <form
          onSubmit={handleManualAdd}
          className="flex flex-wrap items-center gap-2 rounded-[10px] border border-light-outline dark:border-dark-outline bg-light-canvas dark:bg-dark-canvas p-2.5"
        >
          <datalist id="lq-skill-suggestions">
            {availableSkills.map((sk) => (
              <option key={sk} value={sk} />
            ))}
          </datalist>
          <datalist id="lq-role-tag-presets">
            {allRoleTags.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>

          <input
            type="text"
            list="lq-skill-suggestions"
            value={skillInput}
            onChange={(e) => setSkillInput(e.target.value)}
            placeholder="Add skill (catalog or custom)..."
            className="min-w-[190px] flex-1 rounded-md border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface-elevated px-3 py-1.5 text-[13px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-muted dark:placeholder:text-dark-on-surface-muted outline-none focus:border-light-primary dark:focus:border-dark-primary"
          />

          <input
            type="text"
            list="lq-role-tag-presets"
            value={roleTagInput}
            onChange={(e) => setRoleTagInput(e.target.value)}
            placeholder="Role Tag"
            aria-label="Role Tag"
            className="w-[140px] rounded-md border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface-elevated px-2.5 py-1.5 text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface outline-none focus:border-light-primary dark:focus:border-dark-primary"
          />

          <select
            aria-label="Insert Position"
            value={insertMode}
            onChange={(e) => setInsertMode(e.target.value)}
            className="rounded-md border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface-elevated px-2.5 py-1.5 text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface outline-none focus:border-light-primary dark:focus:border-dark-primary cursor-pointer"
          >
            <option value="bottom">Insert: Bottom</option>
            <option value="top">Insert: Top</option>
            <option value="index">Insert: Position #</option>
          </select>

          {insertMode === "index" && (
            <input
              type="number"
              min={1}
              value={insertPosNum}
              onChange={(e) => setInsertPosNum(e.target.value)}
              aria-label="Position number"
              className="w-16 rounded-md border border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface-elevated px-2 py-1.5 text-[12px] font-mono text-light-on-surface dark:text-dark-on-surface outline-none"
            />
          )}

          <button
            type="submit"
            disabled={adding || !skillInput.trim()}
            className="inline-flex items-center gap-1 rounded-md bg-light-primary dark:bg-dark-primary px-3.5 py-1.5 text-[12px] font-semibold text-light-on-primary dark:text-dark-on-primary transition-opacity hover:opacity-90 disabled:opacity-45 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Add
          </button>
        </form>

        {/* Status Filter + Role Tag Filter Pills */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTagFilter("all")}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer tabular-nums ${
                tagFilter === "all"
                  ? "bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary"
                  : "border border-light-outline dark:border-dark-outline bg-light-surface-subtle dark:bg-dark-canvas text-light-on-surface-muted dark:text-dark-on-surface-muted hover:text-light-on-surface dark:hover:text-dark-on-surface"
              }`}
            >
              All Tags ({learningQueueItems.length})
            </button>
            {presentTags.map(([tag, cnt]) => (
              <button
                key={tag}
                type="button"
                onClick={() => setTagFilter(tag)}
                className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer tabular-nums ${
                  tagFilter === tag
                    ? "bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary"
                    : "border border-light-outline dark:border-dark-outline bg-light-surface-subtle dark:bg-dark-canvas text-light-on-surface-muted dark:text-dark-on-surface-muted hover:text-light-on-surface dark:hover:text-dark-on-surface"
                }`}
              >
                {tag} ({cnt})
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-lg border border-light-outline dark:border-dark-outline bg-light-surface-subtle dark:bg-dark-canvas p-0.5 text-[11px]">
            {[
              { value: "all", label: "All" },
              { value: "to_learn", label: "To Learn" },
              { value: "learning", label: "Learning" },
              { value: "done", label: "Done" },
            ].map((st) => (
              <button
                key={st.value}
                type="button"
                onClick={() => setStatusFilter(st.value)}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                  statusFilter === st.value
                    ? "bg-light-surface dark:bg-dark-surface-elevated text-light-on-surface dark:text-dark-on-surface shadow-sm"
                    : "text-light-on-surface-muted dark:text-dark-on-surface-muted hover:text-light-on-surface dark:hover:text-dark-on-surface"
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>
        </div>

        {notice && (
          <div className="rounded-lg border border-light-primary/25 dark:border-dark-primary/25 bg-light-primary-soft/50 dark:bg-dark-primary-soft/30 px-3.5 py-2 text-[12px] font-medium text-light-on-primary-soft dark:text-dark-on-primary-soft">
            {notice}
          </div>
        )}

        {loading && learningQueueItems.length === 0 ? (
          <div className="flex h-48 flex-col items-center justify-center gap-2 rounded-[10px] border border-light-outline dark:border-dark-outline bg-light-canvas/60 dark:bg-dark-canvas/60 text-[13px] text-light-on-surface-muted dark:text-dark-on-surface-muted">
            <Loader2 className="h-5 w-5 animate-spin text-light-primary dark:text-dark-primary" />
            <span>Loading learning queue...</span>
          </div>
        ) : groupedSections.length === 0 ? (
          <div className="flex h-48 flex-col items-center justify-center gap-2 rounded-[10px] border border-dashed border-light-outline-strong dark:border-dark-outline-strong bg-light-canvas/60 dark:bg-dark-canvas/60 px-4 text-center text-[13px] text-light-on-surface-muted dark:text-dark-on-surface-muted">
            <BookOpen className="h-6 w-6 opacity-40" />
            <p className="max-w-md">
              No skills in this view yet. Add one above or click &ldquo;+ Learn&rdquo; from Match Inspector or Market Overview.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {groupedSections.map(([tag, items]) => (
              <div
                key={tag}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handleDropOnGroup(tag);
                }}
                className="rounded-[10px] border border-light-outline dark:border-dark-outline bg-light-canvas dark:bg-dark-canvas p-3 space-y-2"
              >
                <div className="flex items-center justify-between px-1 pb-1.5 border-b border-light-outline/80 dark:border-dark-outline/80">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-light-primary dark:bg-dark-primary opacity-80" />
                    <h2 className="text-[13px] font-semibold tracking-tight text-light-on-surface dark:text-dark-on-surface">
                      {tag}
                    </h2>
                    <span className="rounded-full bg-light-surface-subtle dark:bg-dark-surface-elevated px-2 py-0.5 font-mono text-[10px] font-semibold text-light-on-surface-muted dark:text-dark-on-surface-muted tabular-nums">
                      {items.length}
                    </span>
                  </div>
                  <span className="text-[11px] text-light-on-surface-muted/80 dark:text-dark-on-surface-muted/75">
                    Drag or ↑↓ to reorder
                  </span>
                </div>

                <div className="space-y-1.5">
                  {items.map((it, idx) => {
                    const isExpanded = Boolean(expandedNotes[it.id]);
                    const noteVal =
                      notesDraftById[it.id] !== undefined
                        ? notesDraftById[it.id]
                        : it.notes || "";
                    const isDone = it.status === "done";
                    return (
                      <div
                        key={it.id}
                        draggable
                        onDragStart={() => setDraggedId(it.id)}
                        onDragEnd={() => setDraggedId(null)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          handleDropOnItem(it);
                        }}
                        className={`group rounded-lg border px-3 py-2.5 transition-colors ${
                          draggedId === it.id
                            ? "border-light-primary dark:border-dark-primary bg-light-primary-soft/50 dark:bg-dark-primary-soft/50 opacity-80"
                            : "border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface-subtle hover:border-light-outline-strong dark:hover:border-dark-outline-strong"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <GripVertical className="h-3.5 w-3.5 shrink-0 text-light-on-surface-muted/60 dark:text-dark-on-surface-muted/50 group-hover:text-light-on-surface-muted dark:group-hover:text-dark-on-surface-muted cursor-grab active:cursor-grabbing" />
                            <span
                              className={`font-mono text-[13px] font-semibold ${
                                isDone
                                  ? "text-light-on-surface-muted dark:text-dark-on-surface-muted line-through"
                                  : "text-light-on-surface dark:text-dark-on-surface"
                              }`}
                            >
                              {it.skill_name}
                            </span>
                            <span className="rounded-full bg-light-surface-subtle dark:bg-dark-canvas border border-light-outline/70 dark:border-dark-outline px-2 py-0.5 font-mono text-[10px] font-medium text-light-on-surface-muted dark:text-dark-on-surface-muted tabular-nums">
                              {it.asked_by_count || 0} cos · {it.starred_demand_count || 0}★
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleMoveWithinGroup(it, -1)}
                              aria-label={`Move ${it.skill_name} up`}
                              className="rounded border border-light-outline dark:border-dark-outline p-1 text-light-on-surface-muted dark:text-dark-on-surface-muted hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-surface-subtle dark:hover:bg-dark-canvas disabled:opacity-25 cursor-pointer"
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === items.length - 1}
                              onClick={() => handleMoveWithinGroup(it, 1)}
                              aria-label={`Move ${it.skill_name} down`}
                              className="rounded border border-light-outline dark:border-dark-outline p-1 text-light-on-surface-muted dark:text-dark-on-surface-muted hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-surface-subtle dark:hover:bg-dark-canvas disabled:opacity-25 cursor-pointer"
                            >
                              <ArrowDown className="h-3 w-3" />
                            </button>

                            <select
                              aria-label={`Role tag for ${it.skill_name}`}
                              value={it.role_tag || "General"}
                              onChange={(e) =>
                                handleUpdate(it.id, { role_tag: e.target.value })
                              }
                              className="rounded border border-light-outline dark:border-dark-outline bg-light-surface-subtle dark:bg-dark-canvas px-1.5 py-1 text-[11px] font-medium text-light-on-surface dark:text-dark-on-surface cursor-pointer"
                            >
                              {allRoleTags.map((t) => (
                                <option key={t} value={t}>
                                  {t}
                                </option>
                              ))}
                            </select>

                            <select
                              aria-label={`Status for ${it.skill_name}`}
                              value={it.status}
                              onChange={(e) =>
                                handleUpdate(it.id, { status: e.target.value })
                              }
                              className="rounded border border-light-outline dark:border-dark-outline bg-light-surface-subtle dark:bg-dark-canvas px-1.5 py-1 text-[11px] font-medium text-light-on-surface dark:text-dark-on-surface cursor-pointer"
                            >
                              <option value="to_learn">To Learn</option>
                              <option value="learning">Learning</option>
                              <option value="done">Done</option>
                            </select>

                            <button
                              type="button"
                              onClick={() =>
                                setExpandedNotes((prev) => ({
                                  ...prev,
                                  [it.id]: !prev[it.id],
                                }))
                              }
                              className={`rounded border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                                isExpanded || (it.notes && it.notes.trim())
                                  ? "border-light-primary/40 dark:border-dark-primary/40 bg-light-primary-soft/40 dark:bg-dark-primary-soft/30 text-light-on-primary-soft dark:text-dark-on-primary-soft"
                                  : "border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-canvas text-light-on-surface-muted dark:text-dark-on-surface-muted hover:text-light-on-surface dark:hover:text-dark-on-surface"
                              }`}
                            >
                              {isExpanded ? "Hide" : it.notes && it.notes.trim() ? "Note*" : "Notes"}
                            </button>

                            <button
                              type="button"
                              onClick={() => handlePromote(it)}
                              className="inline-flex items-center gap-1 rounded bg-light-emerald-soft dark:bg-dark-emerald-soft px-2 py-1 text-[11px] font-medium text-light-on-emerald-soft dark:text-dark-on-emerald-soft hover:opacity-90 cursor-pointer"
                              title="Mark Done and add to My Skills"
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              Promote
                            </button>

                            <button
                              type="button"
                              onClick={() => handleDelete(it.id)}
                              aria-label={`Delete ${it.skill_name}`}
                              className="rounded p-1 text-light-on-surface-muted dark:text-dark-on-surface-muted hover:text-light-danger dark:hover:text-dark-danger cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {isExpanded && (
                          <div className="mt-2.5 flex flex-col gap-2 border-t border-light-outline dark:border-dark-outline pt-2.5">
                            <textarea
                              rows={2}
                              value={noteVal}
                              onChange={(e) =>
                                setNotesDraftById((prev) => ({
                                  ...prev,
                                  [it.id]: e.target.value,
                                }))
                              }
                              onBlur={() => {
                                if (noteVal !== (it.notes || "")) {
                                  setSavingNoteId(it.id);
                                  handleUpdate(it.id, { notes: noteVal }).finally(() =>
                                    setSavingNoteId(null)
                                  );
                                }
                              }}
                              placeholder="Study links, subtopics, or practice notes..."
                              className="w-full rounded-md border border-light-outline dark:border-dark-outline bg-light-canvas dark:bg-dark-canvas px-2.5 py-1.5 text-[12px] text-light-on-surface dark:text-dark-on-surface outline-none focus:border-light-primary dark:focus:border-dark-primary"
                            />
                            <div className="flex justify-end">
                              <button
                                type="button"
                                disabled={savingNoteId === it.id || noteVal === (it.notes || "")}
                                onClick={() => {
                                  setSavingNoteId(it.id);
                                  handleUpdate(it.id, { notes: noteVal }).finally(() =>
                                    setSavingNoteId(null)
                                  );
                                }}
                                className="rounded-md bg-light-primary dark:bg-dark-primary px-2.5 py-1 text-[11px] font-semibold text-light-on-primary dark:text-dark-on-primary disabled:opacity-45 cursor-pointer"
                              >
                                {savingNoteId === it.id ? "Saving..." : "Save Note"}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
