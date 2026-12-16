import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  FileUp,
  Loader2,
  PlusCircle,
  RotateCcw,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import { api } from "../api";
import { getProfileBadgeStyle } from "./ProfileFilterBar";

const SOURCE_OPTIONS = [
  "LinkedIn",
  "Careers Page",
  "Referral",
  "Wellfound",
  "Unstop",
  "Other",
];

function parseCsvSkills(text) {
  return Array.from(
    new Set(
      (text || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

export default function AddJdModal({
  isOpen,
  onClose,
  onJdAdded,
  onExploreSkill,
}) {
  const fileInputRef = useRef(null);

  const [pdfFile, setPdfFile] = useState(null);
  const [parsing, setParsing] = useState(false);
  const [parseNotice, setParseNotice] = useState("");

  const [companyName, setCompanyName] = useState("");
  const [role, setRole] = useState("");
  const [source, setSource] = useState("LinkedIn");
  const [packageInfo, setPackageInfo] = useState("");
  const [location, setLocation] = useState("");
  const [deadline, setDeadline] = useState("");
  const [requiredSkillsText, setRequiredSkillsText] = useState("");
  const [preferredSkillsText, setPreferredSkillsText] = useState("");
  const [fullText, setFullText] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleAutoFill = async () => {
    if (!pdfFile && fullText.trim().length < 30) {
      setError("Upload a PDF or paste at least 30 characters of JD text first.");
      return;
    }
    setParsing(true);
    setError("");
    setParseNotice("");
    try {
      const res = await api.parseJD({ file: pdfFile, text: fullText });
      setCompanyName(res?.company_name || "");
      setRole(res?.role || "");
      setPackageInfo(res?.ctc || "");
      setLocation(res?.location || "");
      setDeadline(res?.deadline || "");
      setRequiredSkillsText(
        Array.isArray(res?.required_skills) ? res.required_skills.join(", ") : ""
      );
      setPreferredSkillsText(
        Array.isArray(res?.preferred_skills) ? res.preferred_skills.join(", ") : ""
      );
      if (res?.extracted_text) {
        setFullText(res.extracted_text);
      }

      const missing = [];
      if (!res?.company_name) missing.push("Company");
      if (!res?.role) missing.push("Role");
      if (!res?.ctc) missing.push("CTC");
      if (!res?.location) missing.push("Location");
      if (!res?.deadline) missing.push("Deadline");

      setParseNotice(
        `Auto-filled from ${res?.source_type === "pdf" ? "PDF" : "text"} in ${
          res?.latency_ms ?? 0
        }ms.` +
          (missing.length > 0
            ? ` Left blank: ${missing.join(", ")}. Review before saving.`
            : " All fields extracted — review before saving.")
      );
    } catch (err) {
      setError(err.message || "Auto-fill failed. You can still fill fields manually.");
    } finally {
      setParsing(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!companyName.trim() || !role.trim() || !fullText.trim()) {
      setError("Company, Role, and Full JD Text are required.");
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      const res = await api.addCustomJD({
        company_name: companyName.trim(),
        role: role.trim(),
        source: source || "Other",
        package_info: packageInfo.trim(),
        location: location.trim(),
        deadline: deadline.trim(),
        required_skills: parseCsvSkills(requiredSkillsText),
        preferred_skills: parseCsvSkills(preferredSkillsText),
        full_text: fullText.trim(),
      });

      setResult({
        company_name: companyName.trim(),
        role: role.trim(),
        profile_category: res?.profile_category || "Other",
        sub_profile: res?.sub_profile || "General",
        skills: Array.isArray(res?.skills) ? res.skills : [],
        rag_indexed: Boolean(res?.rag_indexed),
        indexed_chunks: res?.indexed_chunks ?? 0,
        rag_error: res?.rag_error || "",
      });

      if (onJdAdded) onJdAdded();
    } catch (err) {
      setError(err.message || "Failed to save off-campus JD.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = () => {
    setPdfFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    setParseNotice("");
    setCompanyName("");
    setRole("");
    setSource("LinkedIn");
    setPackageInfo("");
    setLocation("");
    setDeadline("");
    setRequiredSkillsText("");
    setPreferredSkillsText("");
    setFullText("");
    setError("");
    setResult(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-jd-modal-title"
    >
      <div
        className="flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Pinned Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-800 px-5 py-3">
          <div>
            <h2
              id="add-jd-modal-title"
              className="text-sm font-semibold tracking-tight text-zinc-100"
            >
              Add Off-Campus JD
            </h2>
            <p className="text-[11px] text-zinc-400">
              Private to your account — auto-fill from PDF or pasted text, verify fields, and index into RAG Chat.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Middle (compact so everything fits cleanly without clipping) */}
        <form
          id="add-jd-form"
          onSubmit={handleSubmit}
          className="flex-1 min-h-0 space-y-3 overflow-y-auto px-5 py-3.5"
        >
          {/* Compact AI Auto-Fill Strip */}
          <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/8 px-3.5 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Wand2 className="h-4 w-4 shrink-0 text-cyan-400" />
                <span className="text-xs font-semibold text-zinc-100">
                  AI Auto-Fill
                </span>
                <span className="hidden sm:inline text-[11px] text-zinc-400">
                  · PDF or TXT (&le; 2 MB) or pasted text
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf,.txt,text/plain"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    setPdfFile(f);
                    setError("");
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-cyan-400/60 hover:text-cyan-200"
                  title={pdfFile ? pdfFile.name : "Upload JD PDF or TXT"}
                >
                  <FileUp className="h-3.5 w-3.5 text-cyan-400" />
                  <span className="max-w-[160px] truncate">
                    {pdfFile ? pdfFile.name : "Upload PDF / TXT"}
                  </span>
                </button>
                {pdfFile && (
                  <button
                    type="button"
                    onClick={() => {
                      setPdfFile(null);
                      if (fileInputRef.current) fileInputRef.current.value = "";
                    }}
                    className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                    aria-label="Remove PDF"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleAutoFill}
                  disabled={parsing || (!pdfFile && fullText.trim().length < 30)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-400 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {parsing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {parsing ? "Parsing..." : "Auto-Fill Fields"}
                </button>
              </div>
            </div>
            <p className="mt-1.5 text-[11px] text-zinc-400">
              Uploaded text is sent to Google Gemini for parsing and is not stored on our servers.
            </p>

            {parseNotice && (
              <div className="mt-2 rounded-lg border border-cyan-500/25 bg-zinc-950/75 px-2.5 py-1 text-[11px] text-cyan-200">
                {parseNotice}
              </div>
            )}
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {result && (
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  <div>
                    <h3 className="text-xs font-semibold text-emerald-200">
                      Saved {result.company_name} — {result.role}
                    </h3>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded border px-2 py-0.5 text-[10px] font-medium ${getProfileBadgeStyle(
                          result.profile_category
                        )}`}
                      >
                        {result.profile_category}
                      </span>
                      <span className="rounded border border-orange-500/35 bg-orange-500/12 px-2 py-0.5 text-[10px] font-medium text-orange-300">
                        {result.sub_profile}
                      </span>
                      {result.rag_indexed ? (
                        <span className="inline-flex items-center gap-1 rounded border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-medium text-cyan-200">
                          <Bot className="h-3 w-3" />
                          Indexed {result.indexed_chunks} chunks in RAG Chat
                        </span>
                      ) : (
                        <span className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-200">
                          Saved (RAG skipped: {result.rag_error || "empty text"})
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-zinc-950/70 px-2.5 py-1 text-[11px] font-medium text-emerald-200 transition hover:bg-zinc-900"
                >
                  <RotateCcw className="h-3 w-3" />
                  Add Another
                </button>
              </div>

              {result.skills.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-1 border-t border-emerald-500/20 pt-2">
                  {result.skills.map((skill) => (
                    <button
                      key={skill}
                      type="button"
                      onClick={() => {
                        onClose();
                        if (onExploreSkill) {
                          onExploreSkill({
                            skill,
                            profile: result.profile_category,
                            subProfile: "All",
                          });
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded border border-teal-500/35 bg-zinc-950/80 px-2 py-0.5 text-[11px] font-medium text-teal-300 transition hover:border-teal-400 hover:bg-teal-500/15"
                    >
                      <span>{skill}</span>
                      <ArrowUpRight className="h-3 w-3 opacity-75" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Row 1: Company + Role */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="modal-jd-company"
                className="mb-1 block text-[11px] font-medium text-zinc-300"
              >
                Company <span className="text-rose-400">*</span>
              </label>
              <input
                id="modal-jd-company"
                type="text"
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="e.g. Razorpay, Sarvam AI"
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-cyan-400"
              />
            </div>

            <div>
              <label
                htmlFor="modal-jd-role"
                className="mb-1 block text-[11px] font-medium text-zinc-300"
              >
                Role <span className="text-rose-400">*</span>
              </label>
              <input
                id="modal-jd-role"
                type="text"
                required
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder="e.g. SDE-1 Backend, AI Engineer"
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-cyan-400"
              />
            </div>
          </div>

          {/* Row 2: CTC, Location, Deadline, Source (4-column compact row) */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label
                htmlFor="modal-jd-package"
                className="mb-1 block text-[11px] font-medium text-zinc-300"
              >
                CTC / Package
              </label>
              <input
                id="modal-jd-package"
                type="text"
                value={packageInfo}
                onChange={(e) => setPackageInfo(e.target.value)}
                placeholder="Blank if omitted"
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-cyan-400"
              />
            </div>

            <div>
              <label
                htmlFor="modal-jd-location"
                className="mb-1 block text-[11px] font-medium text-zinc-300"
              >
                Location
              </label>
              <input
                id="modal-jd-location"
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Bengaluru / Remote"
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-cyan-400"
              />
            </div>

            <div>
              <label
                htmlFor="modal-jd-deadline"
                className="mb-1 block text-[11px] font-medium text-zinc-300"
              >
                Deadline
              </label>
              <input
                id="modal-jd-deadline"
                type="text"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                placeholder="e.g. 25 Dec 2026"
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-cyan-400"
              />
            </div>

            <div>
              <label
                htmlFor="modal-jd-source"
                className="mb-1 block text-[11px] font-medium text-zinc-300"
              >
                Source
              </label>
              <select
                id="modal-jd-source"
                value={source}
                onChange={(e) => setSource(e.target.value)}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-cyan-400"
              >
                {SOURCE_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Row 3: Required & Preferred Skills */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="modal-jd-req-skills"
                className="mb-1 block text-[11px] font-medium text-zinc-300"
              >
                Required Skills (comma-separated)
              </label>
              <input
                id="modal-jd-req-skills"
                type="text"
                value={requiredSkillsText}
                onChange={(e) => setRequiredSkillsText(e.target.value)}
                placeholder="e.g. Python, FastAPI, PostgreSQL"
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-cyan-400"
              />
            </div>

            <div>
              <label
                htmlFor="modal-jd-pref-skills"
                className="mb-1 block text-[11px] font-medium text-zinc-300"
              >
                Preferred Skills (comma-separated)
              </label>
              <input
                id="modal-jd-pref-skills"
                type="text"
                value={preferredSkillsText}
                onChange={(e) => setPreferredSkillsText(e.target.value)}
                placeholder="e.g. Docker, Kubernetes, LangChain"
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-cyan-400"
              />
            </div>
          </div>

          {/* Row 4: Full JD Text */}
          <div>
            <label
              htmlFor="modal-jd-text"
              className="mb-1 block text-[11px] font-medium text-zinc-300"
            >
              Full JD Text <span className="text-rose-400">*</span>
            </label>
            <textarea
              id="modal-jd-text"
              required
              rows={5}
              value={fullText}
              onChange={(e) => setFullText(e.target.value)}
              placeholder="Paste raw JD text here (then click Auto-Fill Fields above), or upload a PDF to extract it automatically..."
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-2 text-xs leading-relaxed text-zinc-100 placeholder-zinc-500 outline-none focus:border-cyan-400"
            />
          </div>
        </form>

        {/* Pinned Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-zinc-800 px-5 py-3">
          <button
            type="button"
            onClick={handleReset}
            className="rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-600 hover:text-zinc-100"
          >
            Clear
          </button>
          <button
            type="submit"
            form="add-jd-form"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <PlusCircle className="h-3.5 w-3.5" />
            )}
            {submitting ? "Saving & Indexing..." : "Save & Index for RAG Chat"}
          </button>
        </div>
      </div>
    </div>
  );
}