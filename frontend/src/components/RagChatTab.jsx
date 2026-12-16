import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Clock,
  ExternalLink,
  Loader2,
  Send,
  Sparkles,
  Trash2,
  User,
  Zap,
} from "lucide-react";
import { streamChat } from "../api";

const STARTER_PROMPTS = [
  "How many roles mention Python and SQL?",
  "Which roles require Docker, Kubernetes, or PostgreSQL?",
  "What skills and architecture are needed for GenAI and RAG Engineer roles?",
  "Compare AI/ML Engineer vs Backend Software Engineer roles and compensation.",
];

const FALLBACK_PROFILES = ["Software", "AI", "ML", "Data", "Quant & Finance", "Product & Consulting", "Core Engineering"];

function stripAbstainPrefix(text) {
  return String(text || "").replace(/^ABSTAIN:\s*/i, "");
}

export default function RagChatTab({
  profileCounts = [],
  onOpenProforma,
}) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [profile, setProfile] = useState("All");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState("");

  const bottomRef = useRef(null);
  const abortRef = useRef(null);

  const profileOptions = useMemo(() => {
    const cats = (profileCounts || [])
      .map((p) => p?.category)
      .filter(Boolean);
    const list = cats.length > 0 ? cats : FALLBACK_PROFILES;
    return ["All", ...Array.from(new Set(list))];
  }, [profileCounts]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streaming]);

  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
  }, []);

  const sendQuery = async (rawQuery) => {
    const query = (rawQuery ?? input).trim();
    if (!query || streaming) return;

    setError("");
    if (rawQuery === undefined) setInput("");

    const userMsgId = `u-${Date.now()}`;
    const assistantMsgId = `a-${Date.now() + 1}`;

    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: "user", text: query, profile },
      {
        id: assistantMsgId,
        role: "assistant",
        text: "",
        citations: [],
        abstained: false,
        cacheHit: false,
        latencyMs: null,
        totalTokens: null,
        isStreaming: true,
      },
    ]);

    setStreaming(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamChat({
        query,
        profile,
        signal: controller.signal,
        onEvent: (evt) => {
          if (evt.type === "meta") {
            const isAbstained = Boolean(evt.abstained);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      citations: isAbstained
                        ? []
                        : Array.isArray(evt.citations)
                        ? evt.citations
                        : [],
                      abstained: isAbstained,
                      cacheHit: Boolean(evt.cache_hit),
                    }
                  : m
              )
            );
          } else if (evt.type === "token") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, text: m.text + (evt.text || "") }
                  : m
              )
            );
          } else if (evt.type === "done") {
            const isAbstained = Boolean(evt.abstained);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      citations: isAbstained
                        ? []
                        : Array.isArray(evt.citations)
                        ? evt.citations
                        : m.citations,
                      abstained: isAbstained,
                      cacheHit: Boolean(evt.cache_hit),
                      latencyMs: evt.latency_ms ?? null,
                      totalTokens: evt.total_tokens ?? null,
                      isStreaming: false,
                    }
                  : m
              )
            );
          } else if (evt.type === "error") {
            setError(evt.message || "RAG stream failed.");
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      text:
                        m.text ||
                        evt.message ||
                        "An error occurred while generating the answer.",
                      isStreaming: false,
                    }
                  : m
              )
            );
          }
        },
      });
    } catch (err) {
      if (err.name !== "AbortError") {
        const isRateLimit =
          err.status === 429 ||
          /rate limit|daily ai|too many requests/i.test(err.message || "");
        const friendlyMsg = isRateLimit
          ? err.message ||
            "Rate limit reached. Please wait a moment or browse JDs directly in JD Explorer."
          : err.message || "Failed to send chat message.";
        setError(friendlyMsg);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  text: m.text || friendlyMsg,
                  rateLimited: isRateLimit,
                  isStreaming: false,
                }
              : m
          )
        );
      }
    } finally {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId && m.isStreaming
            ? { ...m, isStreaming: false }
            : m
        )
      );
      setStreaming(false);
      abortRef.current = null;
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    sendQuery();
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendQuery();
    }
  };

  return (
    <div className="mx-auto flex h-[calc(100vh-145px)] min-h-[420px] max-w-5xl flex-col gap-3 sm:h-[calc(100vh-110px)]">
      {/* Header / Scope Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900/90 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
            <Bot className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-sm font-semibold text-zinc-100">
              JDPilot
            </h1>
            <p className="text-[11px] text-zinc-400">
              Grounded answers over sample/open-source JDs &amp; your private custom JDs
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <label
            htmlFor="rag-profile-scope"
            className="text-[11px] font-medium text-zinc-400"
          >
            Profile scope
          </label>
          <select
            id="rag-profile-scope"
            value={profile}
            onChange={(e) => setProfile(e.target.value)}
            disabled={streaming}
            className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 outline-none focus:border-cyan-400 disabled:opacity-60"
          >
            {profileOptions.map((cat) => (
              <option key={cat} value={cat}>
                {cat === "All" ? "All Profiles" : cat}
              </option>
            ))}
          </select>

          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (!streaming) {
                  setMessages([]);
                  setError("");
                }
              }}
              disabled={streaming}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-400 transition hover:border-zinc-700 hover:text-zinc-200 disabled:opacity-50"
              title="Clear conversation"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      {/* Chat Thread */}
      <div className="flex-1 overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center py-8 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
              <Sparkles className="h-5 w-5" />
            </div>
            <h2 className="mt-4 text-base font-semibold text-zinc-100">
              Ask JDPilot across all indexed JDs
            </h2>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-zinc-400">
              Answers are streamed strictly from retrieved JD chunks with inline
              citations. Click any citation chip to open the full JD in Explorer.
            </p>

            <div className="mt-6 grid w-full max-w-2xl grid-cols-1 gap-2 sm:grid-cols-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => sendQuery(prompt)}
                  className="rounded-xl border border-zinc-800 bg-zinc-950/80 px-3.5 py-2.5 text-left text-xs text-zinc-300 transition hover:border-cyan-500/40 hover:bg-zinc-900 hover:text-zinc-100"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {messages.map((msg) => {
              if (msg.role === "user") {
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div className="flex max-w-[82%] items-start gap-2.5">
                      <div className="rounded-2xl rounded-tr-sm border border-cyan-500/30 bg-cyan-500/10 px-4 py-2.5 text-xs leading-relaxed text-zinc-100">
                        <div className="whitespace-pre-wrap">{msg.text}</div>
                        {msg.profile && msg.profile !== "All" && (
                          <div className="mt-1.5 text-[10px] font-medium text-cyan-300/80">
                            Scope: {msg.profile}
                          </div>
                        )}
                      </div>
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-800 text-zinc-300">
                        <User className="h-3.5 w-3.5" />
                      </div>
                    </div>
                  </div>
                );
              }

              const isAbstained =
                Boolean(msg.abstained) ||
                /don't have enough relevant evidence/i.test(msg.text || "");
              const displayText = isAbstained
                ? stripAbstainPrefix(msg.text)
                : msg.text;
              const visibleCitations = isAbstained ? [] : msg.citations || [];

              return (
                <div key={msg.id} className="flex justify-start">
                  <div className="flex max-w-[95%] items-start gap-2.5 sm:max-w-[90%]">
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
                      <Bot className="h-3.5 w-3.5" />
                    </div>

                    <div className="min-w-0 flex-1 space-y-2.5 rounded-2xl rounded-tl-sm border border-zinc-800 bg-zinc-950/90 px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        {!msg.isStreaming &&
                          displayText.startsWith(
                            "JDPilot AI is temporarily at capacity"
                          ) && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                              <AlertTriangle className="h-3 w-3" />
                              Search Fallback &bull; AI at capacity
                            </span>
                          )}
                        {isAbstained && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                            <AlertTriangle className="h-3 w-3" />
                            Abstained &mdash; insufficient evidence
                          </span>
                        )}
                        {!msg.isStreaming && msg.latencyMs != null && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] text-zinc-400 tabular-nums">
                            {msg.cacheHit ? (
                              <>
                                <Zap className="h-2.5 w-2.5 text-emerald-400" />
                                <span className="text-emerald-300">Cached</span>
                                <span>&middot;</span>
                              </>
                            ) : (
                              <Clock className="h-2.5 w-2.5 text-zinc-500" />
                            )}
                            <span>{msg.latencyMs} ms</span>
                            {msg.totalTokens > 0 && (
                              <>
                                <span>&middot;</span>
                                <span>{msg.totalTokens} tok</span>
                              </>
                            )}
                          </span>
                        )}
                      </div>

                      <div className="whitespace-pre-wrap text-xs leading-relaxed text-zinc-200">
                        {displayText}
                        {msg.isStreaming && (
                          <span className="ml-1 inline-flex items-center gap-1 text-cyan-400">
                            <Loader2 className="inline h-3 w-3 animate-spin" />
                          </span>
                        )}
                      </div>

                      {visibleCitations.length > 0 && (
                        <div className="border-t border-zinc-800/80 pt-2.5">
                          <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                            Citations (click to open in Explorer)
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {visibleCitations.map((cit) => (
                              <button
                                key={`${cit.index}-${cit.source}-${cit.proforma_id}`}
                                type="button"
                                onClick={() =>
                                  onOpenProforma?.({
                                    source: cit.source,
                                    id: cit.proforma_id,
                                  })
                                }
                                title={cit.snippet || `${cit.company} - ${cit.role}`}
                                className="inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-lg border border-zinc-700/80 bg-zinc-900 px-2.5 py-1 text-left text-[11px] text-zinc-300 transition hover:border-cyan-500/50 hover:bg-zinc-800 hover:text-cyan-200"
                              >
                                <span className="font-mono font-semibold text-cyan-400">
                                  [{cit.index}]
                                </span>
                                <span className="max-w-[200px] truncate font-medium text-zinc-100">
                                  {cit.company || `JD #${cit.proforma_id}`}
                                </span>
                                {cit.role && (
                                  <span className="max-w-[160px] truncate text-zinc-400">
                                    &mdash; {cit.role}
                                  </span>
                                )}
                                <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
                                  {cit.section}
                                </span>
                                <ExternalLink className="h-3 w-3 shrink-0 text-zinc-500" />
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={handleSubmit}
        className="flex items-end gap-2 rounded-xl border border-zinc-800 bg-zinc-900/90 p-2.5"
      >
        <textarea
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Ask JDPilot about roles, compensation, skills, requirements, or compare JDs..."
          disabled={streaming}
          className="max-h-32 min-h-[38px] min-w-0 flex-1 resize-none rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-cyan-400 disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={streaming || !input.trim()}
          className="inline-flex h-[38px] shrink-0 items-center gap-1.5 rounded-lg bg-cyan-500 px-4 text-xs font-semibold text-zinc-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {streaming ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Streaming</span>
            </>
          ) : (
            <>
              <Send className="h-3.5 w-3.5" />
              <span>Ask</span>
            </>
          )}
        </button>
      </form>
    </div>
  );
}