import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useIsNativeApp } from "@/lib/platform";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowRight, Check, Eye, EyeOff, Mail, Lock, Loader2, User } from "lucide-react";
import { useEffect, useState } from "react";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { IN_HUB } from "@/integrations/supabase/schema";
import { lovable } from "@/integrations/lovable";
import { CosmicBackground } from "@/components/CosmicBackground";
import { signInWithUsername, signUpWithUsername } from "@/lib/username-auth.functions";
import { rememberPendingBirthDate } from "@/lib/pendingBirthDate";
import { SITE_TAGLINE, seo } from "@/lib/site";
import { WhyLogo } from "@/components/WhyLogo";
import { safeRedirect } from "@/lib/safeRedirect";
import { hasGuestFavorites } from "@/lib/guestImport";

type Mode = "signin" | "signup" | "reset";

const searchSchema = z.object({
  mode: z.enum(["signin", "signup", "reset"]).optional(),
  redirect: z.string().optional(),
});

export const Route = createFileRoute("/auth")({
  head: () => seo({ title: "Sign in or sign up | Why?", path: "/auth", noindex: true }),
  validateSearch: searchSchema,
  component: AuthPage,
});

function AuthPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const [mode, setModeRaw] = useState<Mode>(search.mode ?? "signup");
  const isNative = useIsNativeApp();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  // Neutral age screen for sign-up (store rules for apps children may use):
  // ask for birth month/year without hinting at the cut-off. Under-13s can
  // keep using guest mode, which collects no personal information.
  const [birthMonth, setBirthMonth] = useState("");
  const [birthYear, setBirthYear] = useState("");
  // The age question is asked fresh every time Sign Up opens — nothing is
  // remembered, so a mis-tap never locks anyone out.
  const ageKnown = birthMonth !== "" && birthYear !== "";
  const underAge = ageKnown && ageFrom(Number(birthYear), Number(birthMonth)) < 13;
  const ageOk = ageKnown && !underAge;
  function chooseBirth(month: string, year: string) {
    setBirthMonth(month);
    setBirthYear(year);
  }
  function setMode(next: Mode) {
    if (next === "signup") {
      setBirthMonth("");
      setBirthYear("");
    }
    setMessage(null);
    setModeRaw(next);
  }
  // Follow ?mode= when a link changes it while this page is open.
  useEffect(() => {
    if (search.mode) setMode(search.mode);
  }, [search.mode]);
  const signupBlocked = mode === "signup" && !ageOk;
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ type: "error" | "success"; text: string } | null>(null);
  // Never trust ?redirect= as-is: only same-site paths (see safeRedirect).
  const redirectTo = safeRedirect(search.redirect);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) navigate({ href: redirectTo });
    });
  }, [navigate, redirectTo]);

  const heading =
    mode === "signup"
      ? "Join the curious"
      : mode === "signin"
        ? "Welcome back"
        : "Reset your password";
  const sub =
    mode === "signup"
      ? "Just a username and password — save your streak and coins everywhere."
      : mode === "signin"
        ? "Continue your curiosity journey."
        : "Only works if you added a recovery email to your account.";

  function nextDestination(): string {
    // Guest progress lives in localStorage (src/lib/store.ts). Only favourites
    // move to the account, so only they are worth an import screen.
    if (hasGuestFavorites()) {
      return `/import-guest?redirect=${encodeURIComponent(redirectTo)}`;
    }
    return redirectTo;
  }

  async function handleOAuth(provider: "google" | "apple") {
    setLoading(true);
    setMessage(null);
    // Google/Apple leave the site; keep the birthday picked here so it's saved
    // to the new account when they come back (see BirthdayCard).
    if (mode === "signup" && ageOk) {
      rememberPendingBirthDate({ year: Number(birthYear), month: Number(birthMonth) });
    }
    try {
      // Hosted against the OGSTREAMZ HUB: the hub's own Google/Apple sign-in,
      // which returns to /auth/callback. On Lovable Cloud: Lovable's sign-in.
      if (IN_HUB) {
        const { error } = await supabase.auth.signInWithOAuth({
          provider,
          options: { redirectTo: `${window.location.origin}/auth/callback` },
        });
        if (error) {
          setMessage({
            type: "error",
            text: `${provider === "apple" ? "Apple" : "Google"} sign-in failed. Please try again.`,
          });
        }
        return;
      }
      const result = await lovable.auth.signInWithOAuth(provider, {
        redirect_uri: `${window.location.origin}/auth/callback`,
      });
      if (result.error) {
        setMessage({
          type: "error",
          text: `${provider === "apple" ? "Apple" : "Google"} sign-in failed. Please try again.`,
        });
      } else if (!result.redirected) {
        window.location.assign(nextDestination());
      }
    } finally {
      setLoading(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    setLoading(true);
    try {
      if (mode === "signup") {
        if (!ageOk) {
          setLoading(false);
          return;
        }
        const u = username.trim();
        if (!USERNAME_RE.test(u)) {
          throw new Error("Username: 3–20 letters, numbers, dots, dashes or underscores.");
        }
        if (password.length < 8) throw new Error("Password needs at least 8 characters.");
        const res = await signUpWithUsername({
          data: {
            username: u,
            password,
            birthYear: Number(birthYear),
            birthMonth: Number(birthMonth),
          },
        });
        if ("error" in res) throw new Error(res.error);
        const { error } = await supabase.auth.setSession(res);
        if (error) throw error;
        window.location.assign(nextDestination());
      } else if (mode === "signin") {
        const id = email.trim();
        if (id.includes("@")) {
          const { error } = await supabase.auth.signInWithPassword({ email: id, password });
          if (error) throw new Error("Wrong username or password.");
        } else {
          const res = await signInWithUsername({ data: { username: id, password } });
          if ("error" in res) throw new Error(res.error);
          const { error } = await supabase.auth.setSession(res);
          if (error) throw error;
        }
        window.location.assign(nextDestination());
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}/reset-password`,
        });
        if (error) throw error;
        setMessage({ type: "success", text: "Reset link sent — check your inbox." });
      }
    } catch (err) {
      setMessage({
        type: "error",
        text: err instanceof Error ? err.message : "Something went wrong",
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="relative flex min-h-[100dvh] w-full items-center justify-center px-4 py-10">
      <CosmicBackground />
      <div className="mx-auto w-full max-w-md">
        <div className="mb-6 flex flex-col items-center text-center">
          <Link to="/" aria-label="Why? home">
            <WhyLogo size={64} withWordmark />
          </Link>
          <p className="mt-2 text-xs font-semibold text-white/55">{SITE_TAGLINE}</p>
        </div>

        <motion.div
          layout
          className="glass-strong rounded-4xl border border-white/10 p-6 shadow-[var(--shadow-card)]"
        >
          {mode !== "reset" && (
            <div
              role="tablist"
              aria-label="Sign up or sign in"
              className="mb-5 grid grid-cols-2 gap-1 rounded-2xl bg-white/[0.06] p-1"
            >
              {(
                [
                  ["signup", "Sign up"],
                  ["signin", "Sign in"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={mode === key}
                  onClick={() => mode !== key && setMode(key)}
                  className={`rounded-xl px-3 py-2 text-sm font-black transition ${
                    mode === key ? "text-white shadow" : "text-white/60 hover:text-white"
                  }`}
                  style={mode === key ? { background: "var(--gradient-primary)" } : undefined}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <AnimatePresence mode="wait">
            <motion.div
              key={mode}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2 }}
            >
              <h2 className="font-display text-2xl font-black text-white">{heading}</h2>
              <p className="mt-1 text-sm text-white/60">{sub}</p>
            </motion.div>
          </AnimatePresence>

          {mode === "signup" && underAge && (
            <div className="mt-5 rounded-2xl border border-white/10 bg-white/[0.06] p-4 text-sm leading-relaxed text-white/85">
              <p className="font-bold text-white">Thanks for telling us!</p>
              <p className="mt-1">
                Accounts are for explorers aged 13 and up. You can keep discovering facts as a guest
                — no account needed, and nothing personal is collected.
              </p>
              <button
                type="button"
                onClick={() => chooseBirth("", "")}
                className="mt-3 mr-3 text-xs font-semibold text-white/60 underline"
              >
                Change answer
              </button>
              <Link
                to="/"
                className="mt-3 inline-block rounded-full px-4 py-2 text-sm font-black text-white"
                style={{ background: "var(--gradient-primary)" }}
              >
                Keep exploring as a guest
              </Link>
            </div>
          )}
          {mode === "signup" && !underAge && (
            <BirthDateQuestion month={birthMonth} year={birthYear} onChange={chooseBirth} />
          )}

          {!signupBlocked && (
            <>
              {/* Google and Apple sign-in are web-only: inside the Android/iOS apps
                the OAuth pages would open in the phone's browser (and Google
                blocks its sign-in in app web views), so the apps use email. */}
              {isNative === false && (
                <>
                  <div className="mt-5 space-y-2">
                    <button
                      type="button"
                      onClick={() => handleOAuth("google")}
                      disabled={loading}
                      className="flex w-full items-center justify-center gap-3 rounded-2xl bg-white px-4 py-3 text-sm font-bold text-slate-900 shadow-md transition disabled:opacity-60"
                    >
                      <GoogleIcon />
                      Continue with Google
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOAuth("apple")}
                      disabled={loading}
                      className="flex w-full items-center justify-center gap-3 rounded-2xl bg-black px-4 py-3 text-sm font-bold text-white shadow-md transition disabled:opacity-60"
                    >
                      <AppleIcon />
                      Continue with Apple
                    </button>
                  </div>

                  <div className="my-4 flex items-center gap-3 text-[10px] font-black uppercase tracking-widest text-white/40">
                    <div className="h-px flex-1 bg-white/10" />
                    or
                    <div className="h-px flex-1 bg-white/10" />
                  </div>
                </>
              )}
              {isNative === null && <div className="mt-5" />}

              <form onSubmit={submit} className="space-y-3">
                {mode === "signup" ? (
                  <Field
                    label="Username"
                    value={username}
                    onChange={setUsername}
                    placeholder="CuriousExplorer"
                    icon={<User className="h-4 w-4 text-white/40" />}
                    autoComplete="username"
                    hint={
                      <Rule ok={USERNAME_RE.test(username.trim())}>
                        3–20 letters, numbers, dots, dashes or underscores
                      </Rule>
                    }
                  />
                ) : (
                  <Field
                    label={mode === "signin" ? "Username or email" : "Recovery email"}
                    type={mode === "signin" ? "text" : "email"}
                    value={email}
                    onChange={setEmail}
                    placeholder={mode === "signin" ? "CuriousExplorer" : "you@example.com"}
                    icon={<Mail className="h-4 w-4 text-white/40" />}
                    autoComplete={mode === "signin" ? "username" : "email"}
                  />
                )}
                {mode !== "reset" && (
                  <Field
                    key={`password-${mode}`}
                    label="Password"
                    type="password"
                    value={password}
                    onChange={setPassword}
                    placeholder="••••••••"
                    icon={<Lock className="h-4 w-4 text-white/40" />}
                    autoComplete={mode === "signup" ? "new-password" : "current-password"}
                    hint={
                      mode === "signup" ? (
                        <Rule ok={password.length >= 8}>At least 8 characters</Rule>
                      ) : undefined
                    }
                  />
                )}

                {message && (
                  <div
                    className={`rounded-2xl px-3 py-2 text-xs font-semibold ${
                      message.type === "error"
                        ? "bg-rose-500/10 text-rose-300"
                        : "bg-emerald-500/10 text-emerald-300"
                    }`}
                  >
                    {message.text}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="mt-2 flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-black text-white shadow-[var(--shadow-glow)] transition disabled:opacity-60"
                  style={{ background: "var(--gradient-primary)" }}
                >
                  {loading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <>
                      {mode === "signup" && (
                        <>
                          Create account <ArrowRight className="h-4 w-4" />
                        </>
                      )}
                      {mode === "signin" && (
                        <>
                          Sign in <ArrowRight className="h-4 w-4" />
                        </>
                      )}
                      {mode === "reset" && "Send reset link"}
                    </>
                  )}
                </button>
              </form>
            </>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs">
            {mode === "reset" && (
              <button
                className="font-semibold text-white/70 hover:text-white"
                onClick={() => setMode("signin")}
              >
                ← Back to sign in
              </button>
            )}
            {mode === "signin" && (
              <button className="text-white/50 hover:text-white" onClick={() => setMode("reset")}>
                Forgot password?
              </button>
            )}
          </div>
        </motion.div>

        <div className="mt-6 text-center">
          <Link to="/" className="text-xs font-semibold text-white/50 hover:text-white/80">
            ← Keep exploring as a guest
          </Link>
        </div>
      </div>
    </main>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  placeholder,
  icon,
  autoComplete,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
  icon?: React.ReactNode;
  autoComplete?: string;
  /** Shown under the field, e.g. the rules it must meet. */
  hint?: React.ReactNode;
}) {
  const [show, setShow] = useState(false);
  const isPassword = type === "password";
  return (
    <label className="block">
      <span className="mb-1 block text-[10px] font-black uppercase tracking-widest text-white/50">
        {label}
      </span>
      <div className="flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.04] px-3 py-2.5 focus-within:border-violet-400/50">
        {icon}
        <input
          type={isPassword && show ? "text" : type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoComplete={autoComplete}
          className="w-full bg-transparent text-sm text-white placeholder-white/30 outline-none"
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setShow((v) => !v)}
            aria-label={show ? "Hide password" : "Show password"}
            className="shrink-0 rounded-lg p-1 text-white/55 hover:text-white"
          >
            {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        )}
      </div>
      {hint && <span className="mt-1 block">{hint}</span>}
    </label>
  );
}

const USERNAME_RE = /^[A-Za-z0-9_.-]{3,20}$/;

/** One rule under a field, ticked once it's met. */
function Rule({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-semibold ${ok ? "text-emerald-300" : "text-white/50"}`}
    >
      {ok ? <Check aria-hidden className="h-3 w-3" /> : <span aria-hidden>•</span>}
      {children}
      <span className="sr-only">{ok ? " (done)" : ""}</span>
    </span>
  );
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden>
      <path
        fill="#4285F4"
        d="M22.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h5.9a5 5 0 0 1-2.2 3.3v2.7h3.5c2-1.9 3.3-4.7 3.3-8.2z"
      />
      <path
        fill="#34A853"
        d="M12 23c3 0 5.5-1 7.3-2.7l-3.5-2.7c-1 .7-2.3 1.1-3.8 1.1-2.9 0-5.4-2-6.3-4.6H2v2.9A11 11 0 0 0 12 23z"
      />
      <path fill="#FBBC04" d="M5.7 14.1a6.6 6.6 0 0 1 0-4.2V7H2a11 11 0 0 0 0 10z" />
      <path
        fill="#EA4335"
        d="M12 5.4c1.6 0 3 .6 4.2 1.7L19.4 4A11 11 0 0 0 2 7l3.7 2.9C6.6 7.3 9.1 5.4 12 5.4z"
      />
    </svg>
  );
}

function AppleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden>
      <path d="M16.365 1.43c0 1.14-.42 2.23-1.24 3.03-.88.87-2.06 1.44-3.14 1.35-.13-1.1.42-2.24 1.2-2.98.88-.86 2.28-1.47 3.18-1.4zM20.5 17.36c-.55 1.27-1.22 2.48-2.13 3.4-.79.8-1.79 1.79-3.07 1.79-1.24.02-1.65-.79-3.26-.79s-2.05.78-3.24.81c-1.28.05-2.25-.87-3.05-1.67-2.19-2.19-3.87-6.19-1.61-9.03 1.13-1.4 3.15-2.29 4.98-2.32 1.31-.03 2.55.88 3.36.88.79 0 2.31-1.09 3.9-.93.66.03 2.53.27 3.72 2.02-.09.06-2.23 1.3-2.21 3.87.03 3.08 2.71 4.1 2.61 3.97z" />
    </svg>
  );
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** Whole years of age today for someone born in the given month (1-12). */
function ageFrom(year: number, month: number): number {
  const now = new Date();
  let age = now.getFullYear() - year;
  if (now.getMonth() + 1 < month) age -= 1;
  return age;
}

function BirthDateQuestion({
  month,
  year,
  onChange,
}: {
  month: string;
  year: string;
  onChange: (month: string, year: string) => void;
}) {
  const thisYear = new Date().getFullYear();
  const years = Array.from({ length: 100 }, (_, i) => String(thisYear - i));
  const selectCls =
    "w-full rounded-2xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white outline-none focus:border-violet-400";
  return (
    <fieldset className="mt-5 rounded-2xl border border-white/10 bg-white/[0.04] p-3">
      <legend className="px-1 text-[10px] font-black uppercase tracking-widest text-white/50">
        When were you born?
      </legend>
      <p className="mb-2 px-1 text-xs text-white/55">We ask everyone this.</p>
      <div className="grid grid-cols-2 gap-2">
        <select
          aria-label="Birth month"
          value={month}
          onChange={(e) => onChange(e.target.value, year)}
          className={selectCls}
        >
          <option value="">Month</option>
          {MONTHS.map((m, i) => (
            <option key={m} value={String(i + 1)} className="text-slate-900">
              {m}
            </option>
          ))}
        </select>
        <select
          aria-label="Birth year"
          value={year}
          onChange={(e) => onChange(month, e.target.value)}
          className={selectCls}
        >
          <option value="">Year</option>
          {years.map((y) => (
            <option key={y} value={y} className="text-slate-900">
              {y}
            </option>
          ))}
        </select>
      </div>
    </fieldset>
  );
}
