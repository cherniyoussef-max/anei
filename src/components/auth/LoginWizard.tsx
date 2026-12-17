"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, useState, useSyncExternalStore } from "react";
import type { Locale } from "@/types";
import { authClient } from "@/lib/auth-client";
import { googleAuthErrorMessage } from "@/lib/auth-errors";
import { safeAppRedirect } from "@/lib/security/safe-redirect";
import { normalizeCanonicalEmail } from "@/lib/auth/canonical-identity";
import { GoogleMark } from "@/components/auth/GoogleMark";
import { VerificationChannelForm } from "@/components/auth/VerificationChannelForm";
import { DirectionalIcon } from "@/components/ui/Icon";
import {
  Lock,
  Mail,
  Eye,
  EyeOff,
  ArrowRight,
  Loader2,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";

const emptySubscribe = () => () => {};

export function LoginWizard({
  locale,
  googleConfigured,
}: {
  locale: Locale;
  googleConfigured: boolean;
}) {
  const router = useRouter();
  const search = useSearchParams();
  const ar = locale === "ar";

  const hydrated = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
  const [step, setStep] = useState<1 | 2>(1);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(() =>
    googleAuthErrorMessage(locale, search.get("error")),
  );

  // Step 1: Credentials
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const nextParam = search.get("next");
  const explicitNext = nextParam ? safeAppRedirect(nextParam, locale, "") : "";
  const destination = explicitNext || `/${locale}/dashboard`;

  // Handle Google OAuth via unified post-login handler
  async function handleGoogle() {
    if (googleLoading || loading) return;
    setGoogleLoading(true);
    setError(null);

    try {
      const callbackParams = new URLSearchParams({
        locale,
        intent: "login",
      });
      if (explicitNext) callbackParams.set("next", explicitNext);

      const errorCallbackURL = `/${locale}/connexion?${new URLSearchParams({
        error: "google_auth_failed",
        ...(explicitNext ? { next: explicitNext } : {}),
      })}`;

      const res = await authClient.signIn.social({
        provider: "google",
        callbackURL: `/api/auth/post-login?${callbackParams.toString()}`,
        errorCallbackURL,
      });

      if (res?.error) {
        throw new Error(res.error.message || "GOOGLE_AUTH_ERROR");
      }
    } catch {
      setError(
        ar
          ? "تعذر تسجيل الدخول باستخدام حساب Google. يُرجى استخدام البريد الإلكتروني."
          : "Échec de connexion avec Google. Veuillez utiliser votre adresse e-mail.",
      );
      setGoogleLoading(false);
    }
  }

  // Handle Step 1 Credentials Submit
  async function handleCredentialsSubmit(e: FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) return;

    setLoading(true);
    setError(null);

    const canonicalEmail = normalizeCanonicalEmail(email);

    try {
      const result = await authClient.signIn.email({
        email: canonicalEmail,
        password,
      });

      if (result.error) {
        if (result.error.code === "EMAIL_NOT_VERIFIED") {
          router.push(`/${locale}/verify-email?email=${encodeURIComponent(canonicalEmail)}`);
          return;
        }
        if (result.error.code === "TOO_MANY_ATTEMPTS" || (result.error as { status?: number }).status === 429) {
          throw new Error(
            ar
              ? "تم حظر محاولات تسجيل الدخول مؤقتًا لكثرة المحاولات الفاشلة. يُرجى الانتظار 15 دقيقة."
              : "Trop de tentatives de connexion échouées. Compte temporairement protégé, réessayez dans 15 minutes.",
          );
        }
        throw new Error(
          ar
            ? "البريد الإلكتروني أو كلمة المرور غير صحيحة."
            : "Adresse e-mail ou mot de passe incorrect.",
        );
      }

      // Track login analytics and resolve authoritative onboarding/assurance state
      const trackingRes = await fetch("/api/auth/login-tracking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale, next: explicitNext || undefined }),
      });

      const trackingData = await trackingRes.json().catch(() => ({}));

      if (trackingData.requiresAssurance) {
        setStep(2);
        setLoading(false);
        return;
      }

      const target = trackingData.redirectUrl || destination;
      router.push(target);
      router.refresh();
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : ar
          ? "تعذر تسجيل الدخول."
          : "Impossible de vous connecter.",
      );
      setLoading(false);
    }
  }

  return (
    <div className="anei-auth-login-content w-full" data-login-step={step}>
      {step === 2 ? (
        <VerificationChannelForm
          locale={locale}
          nextOverride={explicitNext || undefined}
          onBackToLogin={() => {
            setStep(1);
            setError(null);
          }}
        />
      ) : (
        <div>
          <div className="anei-auth-login-intro">
            <h1 className="text-2xl font-bold font-sans text-[#0b1f4b] mb-1.5">
              {ar ? "تسجيل الدخول إلى حسابك" : "Connectez-vous à votre espace"}
            </h1>
            <p className="text-sm text-slate-600">
              {ar
                ? "تابع دوراتك ومواعيدك واستخدم الأدوات الخاصة بمساحتك."
                : "Retrouvez vos formations, vos rendez-vous et les outils de votre espace."}
            </p>
          </div>

          {search.get("reset") === "success" && !error && (
            <div
              role="status"
              className="mb-6 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm flex items-start gap-3 shadow-xs"
            >
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div className="flex-1 font-medium">
                {ar
                  ? "تمت إعادة تعيين كلمة المرور بنجاح. يمكنك الآن تسجيل الدخول."
                  : "Votre mot de passe a été réinitialisé avec succès. Vous pouvez maintenant vous connecter."}
              </div>
            </div>
          )}

          {error ? (
            <div
              role="alert"
              className="mb-6 p-4 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm flex items-start gap-3"
            >
              <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div className="flex-1 font-medium">{error}</div>
            </div>
          ) : null}

          {googleConfigured && (
            <>
              <button
                type="button"
                data-testid="google-sign-in"
                aria-label={ar ? "المتابعة باستخدام Google" : "Continuer avec Google"}
                onClick={handleGoogle}
                disabled={googleLoading || loading}
                className="anei-auth-google w-full"
              >
                {googleLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin text-slate-500" />
                ) : (
                  <GoogleMark />
                )}
                <span>
                  {googleLoading
                    ? ar
                      ? "جارٍ الاتصال بـ Google..."
                      : "Connexion à Google..."
                    : ar
                    ? "المتابعة باستخدام Google"
                    : "Continuer avec Google"}
                </span>
              </button>

              <div className="relative my-6 text-center">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-slate-200" />
                </div>
                <span className={`relative bg-white px-3 text-xs text-slate-600 font-semibold ${ar ? "" : "uppercase tracking-wider"}`}>
                  {ar ? "أو باستخدام البريد الإلكتروني" : "ou avec votre adresse e-mail"}
                </span>
              </div>
            </>
          )}

          <form
            onSubmit={handleCredentialsSubmit}
            data-ready={hydrated ? "true" : "false"}
            className="auth-form space-y-5"
          >
            <div>
              <label htmlFor="login-email-input" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                {ar ? "البريد الإلكتروني" : "Email"}
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 start-0 flex items-center ps-3.5 pointer-events-none text-slate-400">
                  <Mail className="w-4 h-4" />
                </span>
                <input
                  id="login-email-input"
                  name="email"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  dir="ltr"
                  type="email"
                  required
                  aria-label={ar ? "البريد الإلكتروني" : "Email"}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nom@exemple.com"
                  className="w-full h-12 auth-input-with-icon !ps-11 pe-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden transition-colors dir-ltr text-left"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="login-password-input" className="block text-xs font-semibold uppercase tracking-wider text-slate-600">
                  {ar ? "كلمة المرور" : "Mot de passe"}
                </label>
                <Link
                  href={`/${locale}/mot-de-passe-oublie`}
                  className="text-xs font-semibold text-[#1b3a7a] hover:text-[#0b1f4b] hover:underline"
                >
                  {ar ? "نسيت كلمة المرور؟" : "Mot de passe oublié ?"}
                </Link>
              </div>
              <div className="relative">
                <span className="absolute inset-y-0 start-0 flex items-center ps-3.5 pointer-events-none text-slate-400">
                  <Lock className="w-4 h-4" />
                </span>
                <input
                  id="login-password-input"
                  name="password"
                  autoComplete="current-password"
                  dir="ltr"
                  type={showPassword ? "text" : "password"}
                  required
                  aria-label={ar ? "كلمة المرور" : "Mot de passe"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={ar ? "أدخل كلمة المرور" : "Votre mot de passe"}
                  className="w-full h-12 auth-input-with-icon auth-input-with-toggle !ps-11 !pe-11 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden transition-colors dir-ltr text-left"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={
                    showPassword
                      ? ar
                        ? "إخفاء كلمة المرور"
                        : "Masquer le mot de passe"
                      : ar
                      ? "إظهار كلمة المرور"
                      : "Afficher le mot de passe"
                  }
                  className="absolute inset-y-0 end-0 grid min-w-11 place-items-center text-slate-600 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A192F] rounded cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                aria-label={ar ? "تسجيل الدخول - الوصول إلى المساحة" : "Accéder à mon espace"}
                disabled={loading}
                className="anei-auth-primary w-full"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{ar ? "جارٍ تسجيل الدخول..." : "Connexion en cours..."}</span>
                  </>
                ) : (
                  <>
                    <span>{ar ? "تسجيل الدخول" : "Accéder à mon espace"}</span>
                    <DirectionalIcon icon={ArrowRight} className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
