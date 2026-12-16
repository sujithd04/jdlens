import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  Radar,
  ShieldCheck,
  User,
} from "lucide-react";
import { api, setAuthToken } from "../api";

export default function AuthScreen({ needsSetup = false, onAuthenticated }) {
  const [mode, setMode] = useState(needsSetup ? "register" : "login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [pendingNotice, setPendingNotice] = useState("");

  useEffect(() => {
    if (needsSetup) setMode("register");
  }, [needsSetup]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setPendingNotice("");

    const trimmedUser = username.trim();
    if (!trimmedUser || !password) {
      setError("Please enter both username and password.");
      return;
    }

    if (mode === "register") {
      if (password.length < 6) {
        setError("Password must be at least 6 characters.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
    }

    setSubmitting(true);
    try {
      if (mode === "login") {
        const res = await api.login({ username: trimmedUser, password });
        if (res?.token && res?.user) {
          setAuthToken(res.token);
          onAuthenticated(res.user);
        }
      } else {
        const res = await api.register({ username: trimmedUser, password });
        if (res?.token && res?.user) {
          setAuthToken(res.token);
          onAuthenticated(res.user);
        } else {
          setPendingNotice(
            res?.message ||
              "Account created! Wait for admin approval, then sign in with your username and password."
          );
          setPassword("");
          setConfirmPassword("");
          setMode("login");
        }
      }
    } catch (err) {
      setError(err.message || "Authentication failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-950 px-4 py-10 text-zinc-100">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900/90 p-7 shadow-2xl">
        {/* Branding */}
        <div className="flex flex-col items-center text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-cyan-500/30 bg-cyan-500/10 text-cyan-400 shadow-lg">
            <Radar className="h-7 w-7" />
          </div>
          <h1 className="mt-3 text-xl font-bold tracking-tight text-zinc-100">
            JDLens
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            {needsSetup
              ? "First-time setup — create your Admin account"
              : "Job Description intelligence — sign in or request access"}
          </p>
        </div>

        {/* First-time Admin Setup Callout */}
        {needsSetup && (
          <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-200">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <span>
              The first account created becomes the approved{" "}
              <strong>Admin</strong>. All future signups will require your
              approval before they can log in.
            </span>
          </div>
        )}

        {/* Mode Switcher */}
        {!needsSetup && (
          <div className="mt-5 grid grid-cols-2 rounded-xl border border-zinc-800 bg-zinc-950 p-1">
            <button
              type="button"
              onClick={() => {
                setMode("login");
                setError("");
              }}
              className={`rounded-lg py-2 text-xs font-semibold transition ${
                mode === "login"
                  ? "bg-zinc-800 text-zinc-100"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("register");
                setError("");
                setPendingNotice("");
              }}
              className={`rounded-lg py-2 text-xs font-semibold transition ${
                mode === "register"
                  ? "bg-zinc-800 text-zinc-100"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Create Account
            </button>
          </div>
        )}

        {pendingNotice && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/12 p-3 text-xs text-amber-200">
            <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>{pendingNotice}</span>
          </div>
        )}

        {error && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="auth-username"
              className="mb-1.5 block text-xs font-medium text-zinc-300"
            >
              Username
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input
                id="auth-username"
                type="text"
                autoComplete="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. sujith"
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 py-2.5 pl-9 pr-3 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-cyan-400"
              />
            </div>
            {mode === "register" && (
              <p className="mt-1 text-[11px] text-zinc-500">
                3–30 characters: letters, numbers, ., _, or -
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="auth-password"
              className="mb-1.5 block text-xs font-medium text-zinc-300"
            >
              Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input
                id="auth-password"
                type="password"
                autoComplete={
                  mode === "login" ? "current-password" : "new-password"
                }
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  mode === "register" ? "At least 6 characters" : "Enter password"
                }
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 py-2.5 pl-9 pr-3 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-cyan-400"
              />
            </div>
          </div>

          {mode === "register" && (
            <div>
              <label
                htmlFor="auth-confirm"
                className="mb-1.5 block text-xs font-medium text-zinc-300"
              >
                Confirm Password
              </label>
              <div className="relative">
                <CheckCircle2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                <input
                  id="auth-confirm"
                  type="password"
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter your password"
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 py-2.5 pl-9 pr-3 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-cyan-400"
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            {needsSetup
              ? "Create Admin Account"
              : mode === "login"
              ? "Sign In"
              : "Request Account"}
          </button>
        </form>
      </div>
    </div>
  );
}