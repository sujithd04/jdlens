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
  X,
} from "lucide-react";
import { api } from "../api";
import { addGuestCustomJd } from "../guestStorage";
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

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!companyName.trim() || !role.trim() || !fullText.trim()) {
      setError("Company, Role, and Full JD Text are required.");
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      const saved = addGuestCustomJd({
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
        company_name: saved.company_name,
        role: saved.role,
        profile_category: saved.profile_category,
        sub_profile: saved.sub_profile,
        skills: saved.skills,
        rag_indexed: false,
        indexed_chunks: 0,
        rag_error: "",
        saved_locally: true,
      });

      if (onJdAdded) onJdAdded();
    } catch (err) {
      setError(err.message || "Failed to save JD locally.");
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

  const removeSkillFromCsv = (currentText, skillToRemove, setter) => {
    const next = parseCsvSkills(currentText).filter((s) => s !== skillToRemove);
    setter(next.join(", "));
  };

  const parsedRequiredSkills = parseCsvSkills(requiredSkillsText);
  const parsedPreferredSkills = parseCsvSkills(preferredSkillsText);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-light-ink-navy/40 p-4 sm:p-6 dark:bg-dark-canvas/75"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-jd-modal-title"
      aria-describedby="add-jd-modal-desc"
    >
      <section
        className="flex max-h-[92vh] w-full max-w-[680px] flex-col overflow-hidden rounded-card border border-light-outline bg-light-surface shadow-xl dark:border-dark-outline dark:bg-dark-surface"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-light-outline p-5 sm:p-6 dark:border-dark-outline">
          <div>
            <h2
              id="add-jd-modal-title"
              className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface"
            >
              Add Custom JD
            </h2>
            <p
              id="add-jd-modal-desc"
              className="mt-1 font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted"
            >
              Upload a PDF/TXT file or paste JD text to auto-extract skills and save locally to your browser
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg p-1.5 text-light-on-surface-muted transition-colors duration-100 ease-out hover:bg-light-surface-subtle hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:bg-dark-surface-subtle dark:hover:text-dark-on-surface"
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        {/* Scrollable Modal Body */}
        <form
          id="add-jd-form"
          onSubmit={handleSubmit}
          className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5 sm:p-6"
        >
          {/* Auto-Fill Dropzone */}
          <div className="flex flex-col gap-3 rounded-lg border border-dashed border-light-outline-strong bg-light-canvas p-4 dark:border-dark-outline-strong dark:bg-dark-canvas">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf,.txt,text/plain"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    if (f && f.size > 2 * 1024 * 1024) {
                      setError("File must be 2 MB or smaller.");
                      return;
                    }
                    setPdfFile(f);
                    setError("");
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-light-outline bg-light-surface text-light-on-surface-muted transition-colors duration-100 hover:border-light-primary hover:text-light-primary dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface-muted dark:hover:border-dark-primary dark:hover:text-dark-primary"
                  aria-label="Browse JD file"
                >
                  <FileUp className="h-5 w-5" />
                </button>
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="block max-w-[260px] cursor-pointer truncate text-left font-label text-label-lg text-light-on-surface hover:text-light-primary dark:text-dark-on-surface dark:hover:text-dark-primary"
                  >
                    {pdfFile ? pdfFile.name : "Drop a JD file here or browse"}
                  </button>
                  <p className="font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                    .pdf or .txt, max 2 MB
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {pdfFile && (
                  <button
                    type="button"
                    onClick={() => {
                      setPdfFile(null);
                      if (fileInputRef.current) fileInputRef.current.value = "";
                    }}
                    className="cursor-pointer rounded-lg p-1.5 text-light-on-surface-muted hover:bg-light-surface-subtle hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:bg-dark-surface-subtle dark:hover:text-dark-on-surface"
                    aria-label="Remove file"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleAutoFill}
                  disabled={parsing || (!pdfFile && fullText.trim().length < 30)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-light-outline bg-light-surface px-3 py-2 font-label text-label-lg text-light-on-surface transition-colors duration-100 ease-out hover:border-light-outline-strong hover:bg-light-surface-subtle disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface dark:hover:border-dark-outline-strong dark:hover:bg-dark-surface-subtle"
                >
                  {parsing ? (
                    <Loader2 className="h-4 w-4 animate-spin text-light-primary dark:text-dark-primary" />
                  ) : (
                    <Sparkles className="h-4 w-4 text-light-primary dark:text-dark-primary" />
                  )}
                  {parsing ? "Parsing..." : "Auto-Parse with Gemini"}
                </button>
              </div>
            </div>

            <p className="font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
              Uploaded text is sent to Google Gemini for parsing and is not stored on our servers.
            </p>

            {parseNotice && (
              <div className="rounded-lg border border-light-primary/25 bg-light-primary-soft px-3 py-1.5 font-label text-label-sm text-light-on-primary-soft dark:border-dark-primary/30 dark:bg-dark-primary-soft dark:text-dark-on-primary-soft">
                {parseNotice}
              </div>
            )}
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded-lg border border-light-danger/25 bg-light-danger-soft px-3 py-2 font-body text-body-sm text-light-on-danger-soft dark:border-dark-danger/35 dark:bg-dark-danger-soft dark:text-dark-on-danger-soft">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {result && (
            <div className="flex flex-col gap-3 rounded-lg border border-light-emerald/25 bg-light-emerald-soft p-4 dark:border-dark-emerald/35 dark:bg-dark-emerald-soft">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-light-emerald dark:text-dark-emerald" />
                  <div>
                    <h3 className="font-title text-title-sm text-light-on-emerald-soft dark:text-dark-on-emerald-soft">
                      Saved {result.company_name} — {result.role}
                    </h3>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full border px-2 py-0.5 font-label text-[11px] ${getProfileBadgeStyle(
                          result.profile_category
                        )}`}
                      >
                        {result.profile_category}
                      </span>
                      <span className="rounded-full bg-light-surface px-2 py-0.5 font-label text-[11px] text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
                        {result.sub_profile}
                      </span>
                      {result.rag_indexed ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-light-primary-soft px-2 py-0.5 font-label text-[11px] text-light-on-primary-soft dark:bg-dark-primary-soft dark:text-dark-on-primary-soft">
                          <Bot className="h-3 w-3" />
                          Indexed {result.indexed_chunks} chunks in RAG Chat
                        </span>
                      ) : (
                        <span className="rounded-full bg-light-surface px-2 py-0.5 font-label text-[11px] text-light-on-surface-muted dark:bg-dark-surface dark:text-dark-on-surface-muted">
                          Saved locally in browser
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-light-outline bg-light-surface px-2.5 py-1 font-label text-label-sm text-light-on-surface transition-colors duration-100 hover:bg-light-surface-subtle dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface dark:hover:bg-dark-surface-subtle"
                >
                  <RotateCcw className="h-3 w-3" />
                  Add Another
                </button>
              </div>

              {result.skills.length > 0 && (
                <div className="flex flex-wrap gap-1.5 border-t border-light-emerald/20 pt-2.5 dark:border-dark-emerald/20">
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
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-light-outline bg-light-surface px-2.5 py-0.5 font-label text-label-sm text-light-on-surface transition-colors duration-100 hover:border-light-primary hover:text-light-primary dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface dark:hover:border-dark-primary dark:hover:text-dark-primary"
                    >
                      <span>{skill}</span>
                      <ArrowUpRight className="h-3 w-3 opacity-75" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 2-Column Form Grid */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Company Name <span className="text-light-danger dark:text-dark-danger">*</span>
              </span>
              <input
                id="modal-jd-company"
                type="text"
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="e.g. Acme Systems"
                className="w-full rounded-lg border border-light-outline bg-light-surface px-3 py-2 font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-muted focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary-soft dark:border-dark-outline dark:bg-dark-canvas dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-muted dark:focus:border-dark-primary dark:focus:ring-dark-primary-soft"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Role Title <span className="text-light-danger dark:text-dark-danger">*</span>
              </span>
              <input
                id="modal-jd-role"
                type="text"
                required
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder="e.g. Backend Software Engineer"
                className="w-full rounded-lg border border-light-outline bg-light-surface px-3 py-2 font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-muted focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary-soft dark:border-dark-outline dark:bg-dark-canvas dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-muted dark:focus:border-dark-primary dark:focus:ring-dark-primary-soft"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Compensation / Package
              </span>
              <input
                id="modal-jd-package"
                type="text"
                value={packageInfo}
                onChange={(e) => setPackageInfo(e.target.value)}
                placeholder="Blank if omitted"
                className="w-full rounded-lg border border-light-outline bg-light-surface px-3 py-2 font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-muted focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary-soft dark:border-dark-outline dark:bg-dark-canvas dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-muted dark:focus:border-dark-primary dark:focus:ring-dark-primary-soft"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Location
              </span>
              <input
                id="modal-jd-location"
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Bengaluru / Remote"
                className="w-full rounded-lg border border-light-outline bg-light-surface px-3 py-2 font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-muted focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary-soft dark:border-dark-outline dark:bg-dark-canvas dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-muted dark:focus:border-dark-primary dark:focus:ring-dark-primary-soft"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Source
              </span>
              <select
                id="modal-jd-source"
                value={source}
                onChange={(e) => setSource(e.target.value)}
                className="w-full cursor-pointer rounded-lg border border-light-outline bg-light-surface px-3 py-2 font-body text-body-md text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline dark:bg-dark-canvas dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary"
              >
                {SOURCE_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Deadline
              </span>
              <input
                id="modal-jd-deadline"
                type="text"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                placeholder="e.g. 25 Dec 2026"
                className="w-full rounded-lg border border-light-outline bg-light-surface px-3 py-2 font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-muted focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary-soft dark:border-dark-outline dark:bg-dark-canvas dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-muted dark:focus:border-dark-primary dark:focus:ring-dark-primary-soft"
              />
            </label>

            {/* Required Skills */}
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <label
                htmlFor="modal-jd-req-skills"
                className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface"
              >
                Extracted Required Skills (comma-separated)
              </label>
              <input
                id="modal-jd-req-skills"
                type="text"
                value={requiredSkillsText}
                onChange={(e) => setRequiredSkillsText(e.target.value)}
                placeholder="e.g. Python, FastAPI, PostgreSQL"
                className="w-full rounded-lg border border-light-outline bg-light-surface px-3 py-2 font-body text-body-sm text-light-on-surface placeholder:text-light-on-surface-muted focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary-soft dark:border-dark-outline dark:bg-dark-canvas dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-muted dark:focus:border-dark-primary dark:focus:ring-dark-primary-soft"
              />
              {parsedRequiredSkills.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {parsedRequiredSkills.map((sk) => (
                    <span
                      key={sk}
                      className="inline-flex items-center gap-1 rounded-full bg-light-emerald-soft px-2.5 py-0.5 font-label text-label-sm text-light-on-emerald-soft dark:bg-dark-emerald-soft dark:text-dark-on-emerald-soft"
                    >
                      {sk}
                      <button
                        type="button"
                        onClick={() =>
                          removeSkillFromCsv(
                            requiredSkillsText,
                            sk,
                            setRequiredSkillsText
                          )
                        }
                        aria-label={`Remove ${sk}`}
                        className="cursor-pointer hover:opacity-75"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Preferred Skills */}
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <label
                htmlFor="modal-jd-pref-skills"
                className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface"
              >
                Preferred Skills (comma-separated)
              </label>
              <input
                id="modal-jd-pref-skills"
                type="text"
                value={preferredSkillsText}
                onChange={(e) => setPreferredSkillsText(e.target.value)}
                placeholder="e.g. Docker, Kubernetes, LangChain"
                className="w-full rounded-lg border border-light-outline bg-light-surface px-3 py-2 font-body text-body-sm text-light-on-surface placeholder:text-light-on-surface-muted focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary-soft dark:border-dark-outline dark:bg-dark-canvas dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-muted dark:focus:border-dark-primary dark:focus:ring-dark-primary-soft"
              />
              {parsedPreferredSkills.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {parsedPreferredSkills.map((sk) => (
                    <span
                      key={sk}
                      className="inline-flex items-center gap-1 rounded-full bg-light-primary-soft px-2.5 py-0.5 font-label text-label-sm text-light-on-primary-soft dark:bg-dark-primary-soft dark:text-dark-on-primary-soft"
                    >
                      {sk}
                      <button
                        type="button"
                        onClick={() =>
                          removeSkillFromCsv(
                            preferredSkillsText,
                            sk,
                            setPreferredSkillsText
                          )
                        }
                        aria-label={`Remove ${sk}`}
                        className="cursor-pointer hover:opacity-75"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Full Job Description Textarea */}
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Full Job Description <span className="text-light-danger dark:text-dark-danger">*</span>
              </span>
              <textarea
                id="modal-jd-text"
                required
                rows={4}
                value={fullText}
                onChange={(e) => setFullText(e.target.value)}
                placeholder="Paste raw JD text here (then click Auto-Parse with Gemini above), or upload a PDF/TXT to extract it automatically..."
                className="w-full rounded-lg border border-light-outline bg-light-surface px-3 py-2 font-body text-body-sm leading-relaxed text-light-on-surface placeholder:text-light-on-surface-muted focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary-soft dark:border-dark-outline dark:bg-dark-canvas dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-muted dark:focus:border-dark-primary dark:focus:ring-dark-primary-soft"
              />
            </label>
          </div>
        </form>

        {/* Modal Footer */}
        <footer className="flex shrink-0 items-center justify-end gap-3 border-t border-light-outline bg-light-canvas px-5 py-4 sm:px-6 dark:border-dark-outline dark:bg-dark-canvas">
          <button
            type="button"
            onClick={handleReset}
            className="cursor-pointer rounded-lg px-4 py-2 font-label text-label-lg text-light-on-surface-muted transition-colors duration-100 ease-out hover:bg-light-surface-subtle hover:text-light-on-surface dark:text-dark-on-surface-muted dark:hover:bg-dark-surface-subtle dark:hover:text-dark-on-surface"
          >
            Clear
          </button>
          <button
            type="submit"
            form="add-jd-form"
            disabled={submitting}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-light-primary px-4 py-2 font-label text-label-lg text-light-on-primary transition-opacity duration-100 ease-out hover:opacity-90 disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary"
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <PlusCircle className="h-3.5 w-3.5" />
            )}
            {submitting ? "Saving..." : "Save Custom JD"}
          </button>
        </footer>
      </section>
    </div>
  );
}