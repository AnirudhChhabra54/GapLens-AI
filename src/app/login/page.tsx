"use client";

// ==============================================================================
// GapLens AI — Authentication & Sample Course Entry
// Clean, calm warm-editorial sign-in card with explicit form labels, password
// visibility toggle, accessible errors, and labeled sample course entry.
// ==============================================================================

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowRight, ChevronLeft, Eye, EyeOff, Lock, Mail, User } from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import { supabase } from "@/lib/supabase/client";
import { Button, GapLensMark, InlineNotice } from "@/components/ui/design-system";

export default function LoginPage() {
  const router = useRouter();
  const { loginCustom, loginAsDemo } = useWorkspace();
  const [tab, setTab] = useState<"signin" | "signup" | "reset" | "update_password">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const mode = params.get("mode");
      if (mode === "signup") {
        setTab("signup");
      } else if (mode === "reset") {
        setTab("reset");
      } else if (mode === "recovery") {
        supabase.auth
          .getUser()
          .then(({ data }) => {
            if (data?.user) {
              setTab("update_password");
            }
          })
          .catch(() => undefined);
      }
    }

    const { data: authListener } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") {
        setTab("update_password");
        setError(null);
        setNotice("Recovery session verified. Set a new password below.");
      }
    });

    return () => {
      authListener?.subscription?.unsubscribe();
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (tab === "reset") {
      if (!email.trim()) {
        setError("Enter the email address associated with your account.");
        return;
      }
      setLoading(true);
      try {
        const redirectTo =
          typeof window !== "undefined" ? `${window.location.origin}/login?mode=recovery` : undefined;
        const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo,
        });
        if (resetError) {
          setError(resetError.message);
          return;
        }
        setNotice(
          "If an account exists for that email, a password recovery link has been sent. Check your inbox."
        );
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Could not send password recovery email."
        );
      } finally {
        setLoading(false);
      }
      return;
    }

    if (tab === "update_password") {
      if (!password.trim() || password.trim().length < 6) {
        setError("Enter a new password of at least 6 characters.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
      setLoading(true);
      try {
        const { error: updateError } = await supabase.auth.updateUser({
          password: password.trim(),
        });
        if (updateError) {
          setError(updateError.message);
          return;
        }
        setPassword("");
        setConfirmPassword("");
        setTab("signin");
        setNotice("Password updated. You can now sign in with your new password.");
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Could not update your password."
        );
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!email.trim() || !password.trim()) {
      setError("Enter both your email address and password.");
      return;
    }
    setLoading(true);

    try {
      if (tab === "signup") {
        const { data: signUpData, error: authError } = await supabase.auth.signUp({
          email: email.trim(),
          password: password.trim(),
          options: {
            data: { full_name: name.trim() || email.split("@")[0] },
          },
        });

        if (authError) {
          setError(authError.message);
          return;
        }

        if (!signUpData.session) {
          setNotice("Account created. Check your email to confirm it, then sign in.");
          return;
        }
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password: password.trim(),
        });

        if (authError) {
          setError(authError.message);
          return;
        }
      }

      await loginCustom(email.trim(), name.trim());
      router.push("/dashboard");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Authentication failed. Please try again."
      );
    } finally {
      setLoading(false);
    }
  };

  const heading =
    tab === "signup"
      ? "Create your account"
      : tab === "reset"
      ? "Reset your password"
      : tab === "update_password"
      ? "Set a new password"
      : "Sign in to your workspace";

  const subheading =
    tab === "signup"
      ? "Start tracking your course materials, learning gaps, and study plan."
      : tab === "reset"
      ? "Enter your email and we will send a recovery link."
      : tab === "update_password"
      ? "Choose a new password for your GapLens account."
      : "Access your saved courses, diagnostics, and revision schedule.";

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-canvas flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-[420px] space-y-6">
        <div className="text-center space-y-2">
          <Link href="/" className="inline-flex items-center gap-2">
            <GapLensMark size={26} />
            <span className="font-medium text-lg tracking-tight text-brandText-primary">
              GapLens AI
            </span>
          </Link>
          <h1 className="font-serif text-[28px] font-medium tracking-[-0.02em] text-brandText-primary pt-1">
            {heading}
          </h1>
          <p className="text-sm text-brandText-secondary">{subheading}</p>
        </div>

        <div className="rounded-panel border border-brandBorder bg-surface p-6 sm:p-7 shadow-card space-y-5">
          {/* Tab Switcher */}
          {(tab === "signin" || tab === "signup") && (
            <div
              role="tablist"
              aria-label="Authentication mode"
              className="flex p-1 rounded-control bg-surface-subtle border border-brandBorder"
            >
              <button
                role="tab"
                type="button"
                aria-selected={tab === "signin"}
                onClick={() => {
                  setTab("signin");
                  setError(null);
                  setNotice(null);
                }}
                className={`flex-1 h-8 rounded text-xs font-medium transition-colors ${
                  tab === "signin"
                    ? "bg-surface text-brandText-primary shadow-subtle"
                    : "text-brandText-secondary hover:text-brandText-primary"
                }`}
              >
                Sign in
              </button>
              <button
                role="tab"
                type="button"
                aria-selected={tab === "signup"}
                onClick={() => {
                  setTab("signup");
                  setError(null);
                  setNotice(null);
                }}
                className={`flex-1 h-8 rounded text-xs font-medium transition-colors ${
                  tab === "signup"
                    ? "bg-surface text-brandText-primary shadow-subtle"
                    : "text-brandText-secondary hover:text-brandText-primary"
                }`}
              >
                Create account
              </button>
            </div>
          )}

          {error && <InlineNotice variant="danger">{error}</InlineNotice>}
          {notice && <InlineNotice variant="success">{notice}</InlineNotice>}

          <form onSubmit={handleSubmit} className="space-y-4">
            {tab === "signup" && (
              <div>
                <label
                  htmlFor="auth-full-name"
                  className="block text-xs font-medium text-brandText-primary mb-1.5"
                >
                  Full name
                </label>
                <div className="relative">
                  <User className="absolute left-3 top-2.5 h-4 w-4 text-brandText-muted" strokeWidth={1.6} />
                  <input
                    id="auth-full-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your name"
                    autoComplete="name"
                    className="w-full h-10 rounded-control border border-brandBorder bg-surface pl-9 pr-3 text-sm text-brandText-primary placeholder:text-brandText-muted focus:border-accent focus:outline-none"
                  />
                </div>
              </div>
            )}

            {tab !== "update_password" && (
              <div>
                <label
                  htmlFor="auth-email"
                  className="block text-xs font-medium text-brandText-primary mb-1.5"
                >
                  Email address
                </label>
                <div className="relative">
                  <Mail className="absolute left-3 top-2.5 h-4 w-4 text-brandText-muted" strokeWidth={1.6} />
                  <input
                    id="auth-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@university.edu"
                    autoComplete="email"
                    required
                    className="w-full h-10 rounded-control border border-brandBorder bg-surface pl-9 pr-3 text-sm text-brandText-primary placeholder:text-brandText-muted focus:border-accent focus:outline-none"
                  />
                </div>
              </div>
            )}

            {tab !== "reset" && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="auth-password"
                    className="block text-xs font-medium text-brandText-primary"
                  >
                    {tab === "update_password" ? "New password" : "Password"}
                  </label>
                  {tab === "signin" && (
                    <button
                      type="button"
                      onClick={() => {
                        setTab("reset");
                        setError(null);
                        setNotice(null);
                      }}
                      className="text-xs font-medium text-accent hover:underline"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="absolute left-3 top-2.5 h-4 w-4 text-brandText-muted" strokeWidth={1.6} />
                  <input
                    id="auth-password"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={tab === "update_password" ? "Enter new password" : "Enter password"}
                    autoComplete={
                      tab === "signup" || tab === "update_password"
                        ? "new-password"
                        : "current-password"
                    }
                    required
                    className="w-full h-10 rounded-control border border-brandBorder bg-surface pl-9 pr-10 text-sm text-brandText-primary placeholder:text-brandText-muted focus:border-accent focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2 top-1.5 h-7 w-7 flex items-center justify-center rounded text-brandText-muted hover:text-brandText-primary"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" strokeWidth={1.6} />
                    ) : (
                      <Eye className="h-4 w-4" strokeWidth={1.6} />
                    )}
                  </button>
                </div>
              </div>
            )}

            {tab === "update_password" && (
              <div>
                <label
                  htmlFor="auth-confirm-password"
                  className="block text-xs font-medium text-brandText-primary mb-1.5"
                >
                  Confirm new password
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-2.5 h-4 w-4 text-brandText-muted" strokeWidth={1.6} />
                  <input
                    id="auth-confirm-password"
                    type={showPassword ? "text" : "password"}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    autoComplete="new-password"
                    required
                    className="w-full h-10 rounded-control border border-brandBorder bg-surface pl-9 pr-3 text-sm text-brandText-primary placeholder:text-brandText-muted focus:border-accent focus:outline-none"
                  />
                </div>
              </div>
            )}

            <Button type="submit" variant="primary" size="lg" className="w-full" disabled={loading}>
              <span>
                {loading
                  ? tab === "signup"
                    ? "Creating account..."
                    : tab === "reset"
                    ? "Sending recovery link..."
                    : tab === "update_password"
                    ? "Updating password..."
                    : "Signing in..."
                  : tab === "signup"
                  ? "Create account"
                  : tab === "reset"
                  ? "Send recovery link"
                  : tab === "update_password"
                  ? "Update password"
                  : "Sign in"}
              </span>
              {!loading && <ArrowRight className="h-4 w-4" strokeWidth={1.75} />}
            </Button>

            {(tab === "reset" || tab === "update_password") && (
              <div className="text-center pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setTab("signin");
                    setError(null);
                    setNotice(null);
                  }}
                  className="text-xs text-brandText-secondary hover:text-brandText-primary font-medium inline-flex items-center gap-1 transition-colors"
                >
                  <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.6} />
                  <span>Back to sign in</span>
                </button>
              </div>
            )}
          </form>

          {/* Local Sample Course Preview */}
          <div className="pt-4 border-t border-brandBorder space-y-2.5">
            <p className="text-xs text-brandText-muted text-center">
              Want to inspect the interface with synthetic CS-301 data?
            </p>
            <Button
              type="button"
              variant="secondary"
              size="md"
              className="w-full"
              onClick={() => {
                loginAsDemo();
                router.push("/dashboard");
              }}
            >
              <span>Explore sample course (OS CS-301)</span>
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.6} />
            </Button>
          </div>

          <div className="pt-2 text-center">
            <Link
              href="/"
              className="text-xs text-brandText-secondary hover:text-brandText-primary font-medium inline-flex items-center gap-1 transition-colors"
            >
              <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.6} />
              <span>Back to overview</span>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
