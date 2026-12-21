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
    <div className="mx-auto flex h-[calc(100vh-145px)] min-h-[460px] w-full max-w-[1040px] flex-col gap-5 sm:h-[calc(100vh-120px)]">
      {/* Top Scope Bar */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-light-outline bg-light-surface p-4 dark:border-dark-outline dark:bg-dark-surface">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-light-primary-soft text-light-on-primary-soft dark:bg-dark-primary-soft dark:text-dark-on-primary-soft">
            <Bot className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
              JDPilot
            </h1>
            <p className="font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
              Grounded answers over indexed JDs &amp; your private custom JDs
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <label
              htmlFor="rag-profile-scope"
              className="font-label text-label-md text-light-on-surface-muted dark:text-dark-on-surface-muted"
            >
              Profile scope
            </label>
            <select
              id="rag-profile-scope"
              value={profile}
              onChange={(e) => setProfile(e.target.value)}
              disabled={streaming}
              className="cursor-pointer rounded-lg border border-light-outline bg-light-surface px-3 py-1.5 font-label text-label-lg text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:opacity-60 dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary"
            >
              {profileOptions.map((cat) => (
                <option key={cat} value={cat}>
                  {cat === "All" ? "All Profiles" : cat}
                </option>
              ))}
            </select>
          </div>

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
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-light-outline bg-light-surface px-3 py-1.5 font-label text-label-lg text-light-on-surface-muted transition-colors duration-100 hover:bg-light-surface-subtle hover:text-light-on-surface disabled:opacity-50 dark:border-dark-outline dark:bg-dark-surface dark:text-dark-on-surface-muted dark:hover:bg-dark-surface-subtle dark:hover:text-dark-on-surface"
              title="Clear conversation"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </section>

      {/* Chat Thread */}
      <section
        aria-label="Conversation history"
        className="flex-1 overflow-y-auto pr-1"
      >
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center rounded-card border border-light-outline bg-light-surface px-6 py-10 text-center dark:border-dark-outline dark:bg-dark-surface">
            <div className="flex h-12 w-12 items-center justify-center rounded-card bg-light-primary-soft text-light-on-primary-soft dark:bg-dark-primary-soft dark:text-dark-on-primary-soft">
              <Sparkles className="h-5 w-5" />
            </div>
            <h2 className="mt-4 font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
              Ask JDPilot across all indexed JDs
            </h2>
            <p className="mt-1.5 max-w-md font-body text-body-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
              Answers are streamed strictly from retrieved JD chunks with inline citations. Click any citation chip to open the full JD in Explorer.
            </p>

            <div className="mt-6 flex max-w-2xl flex-wrap items-center justify-center gap-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => sendQuery(prompt)}
                  className="cursor-pointer rounded-full border border-light-outline bg-light-surface-subtle px-3.5 py-2 font-label text-label-md text-light-on-surface-muted transition-colors duration-100 ease-out hover:border-light-primary hover:bg-light-primary-soft hover:text-light-on-primary-soft dark:border-dark-outline dark:bg-dark-surface-subtle dark:text-dark-on-surface-muted dark:hover:border-dark-primary dark:hover:bg-dark-primary-soft dark:hover:text-dark-on-primary-soft"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            {messages.map((msg) => {
              if (msg.role === "user") {
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div className="flex max-w-xl items-start gap-2.5">
                      <div className="rounded-card bg-light-ink-navy px-5 py-3 font-body text-body-md text-light-on-ink-navy dark:bg-dark-ink-navy dark:text-dark-on-ink-navy">
                        <div className="whitespace-pre-wrap">{msg.text}</div>
                        {msg.profile && msg.profile !== "All" && (
                          <div className="mt-1.5 font-label text-[11px] opacity-75">
                            Scope: {msg.profile}
                          </div>
                        )}
                      </div>
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-light-outline bg-light-surface-subtle text-light-on-surface-muted dark:border-dark-outline dark:bg-dark-surface-subtle dark:text-dark-on-surface-muted">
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
              const isFallback =
                !msg.isStreaming &&
                displayText.startsWith(
                  "JDPilot AI is temporarily at capacity"
                );

              return (
                <article
                  key={msg.id}
                  className="flex flex-col gap-4 rounded-card border border-light-outline bg-light-surface p-5 sm:p-6 dark:border-dark-outline dark:bg-dark-surface"
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-light-primary-soft text-light-on-primary-soft dark:bg-dark-primary-soft dark:text-dark-on-primary-soft">
                      <Bot className="h-4 w-4" />
                    </div>

                    {isFallback && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-light-amber-soft px-2.5 py-0.5 font-label text-label-sm text-light-on-amber-soft dark:bg-dark-amber-soft dark:text-dark-on-amber-soft">
                        <AlertTriangle className="h-3 w-3" />
                        Search Fallback &middot; AI at capacity
                      </span>
                    )}

                    {isAbstained && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-light-amber-soft px-2.5 py-0.5 font-label text-label-sm text-light-on-amber-soft dark:bg-dark-amber-soft dark:text-dark-on-amber-soft">
                        <AlertTriangle className="h-3 w-3" />
                        Abstained &mdash; insufficient evidence
                      </span>
                    )}

                    {!msg.isStreaming && msg.latencyMs != null && (
                      <span className="inline-flex items-center gap-1.5 font-mono text-mono-sm text-light-on-surface-muted tabular-nums dark:text-dark-on-surface-muted">
                        {msg.cacheHit ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-light-emerald-soft px-2 py-0.5 font-label text-[11px] text-light-on-emerald-soft dark:bg-dark-emerald-soft dark:text-dark-on-emerald-soft">
                            <Zap className="h-2.5 w-2.5" />
                            Cached
                          </span>
                        ) : (
                          <Clock className="h-3 w-3" />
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

                  <div className="whitespace-pre-wrap font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                    {displayText}
                    {msg.isStreaming && (
                      <span className="ml-1.5 inline-flex items-center text-light-primary dark:text-dark-primary">
                        <Loader2 className="inline h-3.5 w-3.5 animate-spin" />
                      </span>
                    )}
                  </div>

                  {visibleCitations.length > 0 && (
                    <footer className="flex flex-col gap-2 border-t border-light-outline pt-3 dark:border-dark-outline">
                      <span className="font-label text-label-sm text-light-on-surface-muted dark:text-dark-on-surface-muted">
                        Citations (click to open in Explorer)
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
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
                            className="inline-flex max-w-full cursor-pointer flex-wrap items-center gap-1.5 rounded-full border border-light-outline bg-light-surface-subtle px-3 py-1 text-left font-label text-label-sm text-light-on-surface transition-colors duration-100 ease-out hover:border-light-primary hover:bg-light-primary-soft dark:border-dark-outline dark:bg-dark-surface-subtle dark:text-dark-on-surface dark:hover:border-dark-primary dark:hover:bg-dark-primary-soft"
                          >
                            <span className="font-mono text-light-on-primary-soft dark:text-dark-on-primary-soft">
                              [{cit.index}]
                            </span>
                            <span className="max-w-[200px] truncate font-medium">
                              {cit.company || `JD #${cit.proforma_id}`}
                            </span>
                            {cit.role && (
                              <span className="max-w-[160px] truncate text-light-on-surface-muted dark:text-dark-on-surface-muted">
                                &mdash; {cit.role}
                              </span>
                            )}
                            {cit.section && (
                              <span className="text-light-on-surface-muted dark:text-dark-on-surface-muted">
                                [{cit.section}]
                              </span>
                            )}
                            <ExternalLink className="h-3 w-3 shrink-0 text-light-on-surface-muted dark:text-dark-on-surface-muted" />
                          </button>
                        ))}
                      </div>
                    </footer>
                  )}
                </article>
              );
            })}
            <div ref={bottomRef} />
          </div>
        )}
      </section>

      {error && (
        <div className="rounded-lg border border-light-danger/25 bg-light-danger-soft px-3.5 py-2 font-body text-body-sm text-light-on-danger-soft dark:border-dark-danger/35 dark:bg-dark-danger-soft dark:text-dark-on-danger-soft">
          {error}
        </div>
      )}

      {/* Bottom Composer */}
      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-3 rounded-card border border-light-outline bg-light-surface p-4 dark:border-dark-outline dark:bg-dark-surface"
      >
        {messages.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {STARTER_PROMPTS.slice(0, 3).map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={streaming}
                onClick={() => sendQuery(prompt)}
                className="cursor-pointer rounded-full border border-light-outline bg-light-surface-subtle px-3 py-1 font-label text-label-sm text-light-on-surface-muted transition-colors duration-100 ease-out hover:border-light-primary hover:bg-light-primary-soft hover:text-light-on-primary-soft disabled:opacity-50 dark:border-dark-outline dark:bg-dark-surface-subtle dark:text-dark-on-surface-muted dark:hover:border-dark-primary dark:hover:bg-dark-primary-soft dark:hover:text-dark-on-primary-soft"
              >
                {prompt}
              </button>
            ))}
          </div>
        )}

        <div className="flex items-end gap-3">
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask about compensation, required stacks, or specific roles across indexed JDs..."
            aria-label="Ask JDPilot"
            disabled={streaming}
            className="max-h-32 min-h-[48px] min-w-0 flex-1 resize-none rounded-lg border border-light-outline bg-light-canvas px-3 py-2 font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-muted focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary-soft disabled:opacity-60 dark:border-dark-outline dark:bg-dark-canvas dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-muted dark:focus:border-dark-primary dark:focus:ring-dark-primary-soft"
          />
          <button
            type="submit"
            disabled={streaming || !input.trim()}
            className="inline-flex h-[48px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-light-primary px-5 font-label text-label-lg text-light-on-primary transition-opacity duration-100 ease-out hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary"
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
        </div>
      </form>
    </div>
  );
}