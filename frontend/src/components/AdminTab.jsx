import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  FileText,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Square,
  CheckSquare,
  Trash2,
  UserCheck,
  UserX,
  X,
} from "lucide-react";
import { api } from "../api";

const STATUS_BADGE = {
  pending: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  approved: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
  rejected: "border-rose-500/40 bg-rose-500/15 text-rose-300",
  revoked: "border-rose-500/40 bg-rose-500/15 text-rose-300",
};

const DEFAULT_ITEMS = [
  {
    id: "seed-skill-matcher-pdf-section",
    text: "Skill Matcher: Add PDF resume upload option that extracts skills specifically from the 'Technical Skills' (or similar heading) section rather than the whole resume.",
    done: false,
  },
];

function parseChecklistText(rawText) {
  const lines = (rawText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return DEFAULT_ITEMS;
  return lines.map((line, idx) => {
    const done = /^\[(?:x|X)\]\s*/.test(line);
    const cleaned = line
      .replace(/^(?:[-*•]\s*)?(?:\[(?: |x|X)\]\s*)?/, "")
      .trim();
    return {
      id: `item-${idx}-${cleaned.slice(0, 12)}`,
      text: cleaned,
      done,
    };
  });
}

function serializeChecklist(items) {
  return items
    .map((it) => `${it.done ? "[x]" : "[ ]"} ${it.text.trim()}`)
    .join("\n");
}

export default function AdminTab({ onPendingCountChange }) {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState("");

  const [draftLine, setDraftLine] = useState("");
  const [checklist, setChecklist] = useState(DEFAULT_ITEMS);
  const [editingId, setEditingId] = useState(null);
  const [editingText, setEditingText] = useState("");
  const [notesLoading, setNotesLoading] = useState(true);
  const [savingNotes, setSavingNotes] = useState(false);
  const [notesSavedMsg, setNotesSavedMsg] = useState("");

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await api.listUsers();
      const list = Array.isArray(res?.users) ? res.users : [];
      setUsers(list);
      if (onPendingCountChange) {
        onPendingCountChange(res?.pending_count ?? 0);
      }
    } catch (err) {
      setError(err.message || "Failed to load users.");
    } finally {
      setLoading(false);
    }
  }, [onPendingCountChange]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    let active = true;
    api
      .getRoadmapNotes()
      .then((res) => {
        if (active && typeof res?.notes === "string") {
          setChecklist(parseChecklistText(res.notes));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setNotesLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const persistChecklist = async (nextItems) => {
    setChecklist(nextItems);
    setSavingNotes(true);
    setNotesSavedMsg("");
    try {
      await api.saveRoadmapNotes(serializeChecklist(nextItems));
      setNotesSavedMsg("Saved");
      setTimeout(() => setNotesSavedMsg(""), 2000);
    } catch (err) {
      setError(err.message || "Failed to save checklist.");
    } finally {
      setSavingNotes(false);
    }
  };

  const handleAddItem = async (e) => {
    e.preventDefault();
    const cleaned = draftLine.trim();
    if (!cleaned) return;
    const next = [
      ...checklist,
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text: cleaned, done: false },
    ];
    setDraftLine("");
    await persistChecklist(next);
  };

  const handleToggleItem = async (id) => {
    const next = checklist.map((it) => (it.id === id ? { ...it, done: !it.done } : it));
    await persistChecklist(next);
  };

  const handleStartEdit = (item) => {
    setEditingId(item.id);
    setEditingText(item.text);
  };

  const handleCommitEdit = async (id) => {
    const cleaned = editingText.trim();
    setEditingId(null);
    if (!cleaned) return;
    const next = checklist.map((it) => (it.id === id ? { ...it, text: cleaned } : it));
    await persistChecklist(next);
  };

  const handleDeleteItem = async (id) => {
    const next = checklist.filter((it) => it.id !== id);
    await persistChecklist(next);
  };

  const handleAction = async (userId, action) => {
    setBusyId(userId);
    setError("");
    try {
      if (action === "delete") {
        await api.deleteUser(userId);
      } else {
        await api.updateUserStatus(userId, action);
      }
      await loadUsers();
    } catch (err) {
      setError(err.message || `Failed to ${action} user.`);
    } finally {
      setBusyId(null);
    }
  };

  const pendingUsers = users.filter((u) => u.status === "pending");
  const approvedCount = users.filter((u) => u.status === "approved").length;

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900/90 p-5">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-emerald-400" />
            <h1 className="text-lg font-semibold tracking-tight text-zinc-100">
              User Access &amp; Approvals
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-zinc-400">
            Approve new accounts before they can sign in. Each user gets their
            own isolated skills, notes, stars, and off-campus JDs.
          </p>
        </div>

        <button
          type="button"
          onClick={loadUsers}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-800 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-4">
          <div className="text-xs text-zinc-400">Pending Approval</div>
          <div className="mt-1 font-mono text-2xl font-bold text-amber-400 tabular-nums">
            {pendingUsers.length}
          </div>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-4">
          <div className="text-xs text-zinc-400">Approved Accounts</div>
          <div className="mt-1 font-mono text-2xl font-bold text-emerald-400 tabular-nums">
            {approvedCount}
          </div>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-4">
          <div className="text-xs text-zinc-400">Total Users</div>
          <div className="mt-1 font-mono text-2xl font-bold text-zinc-100 tabular-nums">
            {users.length}
          </div>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Users List */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-200">Registered Users</h2>
          <span className="text-xs text-zinc-500">{users.length} total</span>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-10 text-xs text-zinc-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-emerald-400" />
            Loading accounts...
          </div>
        ) : users.length === 0 ? (
          <div className="py-8 text-center text-xs text-zinc-500">
            No registered users found.
          </div>
        ) : (
          <div className="divide-y divide-zinc-800/80">
            {users.map((u) => {
              const isAdmin = u.role === "admin";
              const isBusy = busyId === u.id;
              return (
                <div
                  key={u.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-sm font-medium text-zinc-100">
                      {u.username}
                    </span>
                    {u.email && (
                      <span className="text-xs text-zinc-400">{u.email}</span>
                    )}
                    {isAdmin && (
                      <span className="rounded border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
                        Admin
                      </span>
                    )}
                    <span
                      className={`rounded border px-2 py-0.5 text-[10px] font-medium capitalize ${
                        STATUS_BADGE[u.status] || STATUS_BADGE.pending
                      }`}
                    >
                      {u.status}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] text-zinc-500">
                      <Clock className="h-3 w-3" />
                      {u.created_at || "—"}
                    </span>
                  </div>

                  {!isAdmin && (
                    <div className="flex items-center gap-2">
                      {u.status !== "approved" ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleAction(u.id, "approve")}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/12 px-2.5 py-1 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
                        >
                          <UserCheck className="h-3.5 w-3.5" />
                          Approve
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleAction(u.id, "revoke")}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/12 px-2.5 py-1 text-xs font-medium text-amber-300 transition hover:bg-amber-500/20 disabled:opacity-50"
                        >
                          <UserX className="h-3.5 w-3.5" />
                          Revoke
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleAction(u.id, "delete")}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-400 transition hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-50"
                        title="Delete user and all their saved data"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Future Improvements Checklist */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/90 p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-cyan-400" />
              <h2 className="text-sm font-semibold tracking-tight text-zinc-100">
                Future Improvements Checklist
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-zinc-400">
              Type a line and add it to the checklist—check off, edit inline anytime, or remove items. Saved in Neon.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs">
            {(savingNotes || notesLoading) && (
              <span className="inline-flex items-center gap-1 text-zinc-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" />
                Syncing...
              </span>
            )}
            {notesSavedMsg && !savingNotes && (
              <span className="inline-flex items-center gap-1 text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {notesSavedMsg}
              </span>
            )}
            <button
              type="button"
              onClick={() => persistChecklist(checklist)}
              disabled={savingNotes || notesLoading}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs font-medium text-zinc-200 transition hover:border-cyan-400/50"
            >
              <Save className="h-3.5 w-3.5 text-cyan-400" />
              Save
            </button>
          </div>
        </div>

        {/* Add-to-Checklist Input Line */}
        <form onSubmit={handleAddItem} className="flex gap-2">
          <input
            type="text"
            value={draftLine}
            onChange={(e) => setDraftLine(e.target.value)}
            placeholder="Write a future improvement note and press Enter or Add..."
            className="flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-cyan-400"
          />
          <button
            type="submit"
            disabled={!draftLine.trim() || savingNotes}
            className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-400 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Plus className="h-3.5 w-3.5" />
            Add to Checklist
          </button>
        </form>

        {/* Editable Checklist Items */}
        <div className="divide-y divide-zinc-800/70 rounded-lg border border-zinc-800 bg-zinc-950/60">
          {checklist.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-zinc-500">
              No checklist items yet. Add one above.
            </div>
          ) : (
            checklist.map((item) => {
              const isEditing = editingId === item.id;
              return (
                <div
                  key={item.id}
                  className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-xs"
                >
                  <div className="flex flex-1 items-start gap-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => handleToggleItem(item.id)}
                      className="mt-0.5 shrink-0 text-zinc-300 transition hover:text-cyan-400"
                      aria-label={item.done ? "Mark incomplete" : "Mark complete"}
                    >
                      {item.done ? (
                        <CheckSquare className="h-4 w-4 text-emerald-400" />
                      ) : (
                        <Square className="h-4 w-4 text-zinc-500" />
                      )}
                    </button>

                    {isEditing ? (
                      <input
                        type="text"
                        autoFocus
                        value={editingText}
                        onChange={(e) => setEditingText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleCommitEdit(item.id);
                          } else if (e.key === "Escape") {
                            setEditingId(null);
                          }
                        }}
                        className="flex-1 rounded border border-cyan-400 bg-zinc-900 px-2 py-1 text-xs text-zinc-100 outline-none"
                      />
                    ) : (
                      <span
                        onClick={() => handleStartEdit(item)}
                        title="Click to edit"
                        className={`flex-1 cursor-text leading-relaxed ${
                          item.done ? "text-zinc-500 line-through" : "text-zinc-200"
                        }`}
                      >
                        {item.text}
                      </span>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {isEditing ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleCommitEdit(item.id)}
                          className="rounded p-1 text-emerald-400 hover:bg-zinc-800"
                          title="Save edit"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded p-1 text-zinc-400 hover:bg-zinc-800"
                          title="Cancel edit"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleStartEdit(item)}
                        className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-cyan-300"
                        title="Edit item"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleDeleteItem(item.id)}
                      className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-rose-400"
                      title="Delete item"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}