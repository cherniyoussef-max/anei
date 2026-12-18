"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Mail,
  MessageSquare,
  ShieldCheck,
  RotateCw,
  ArrowRight,
  ArrowLeft,
  AlertCircle,
  Loader2,
  CheckCircle2,
  LogOut,
} from "lucide-react";
import type { Locale } from "@/types";
import { authClient } from "@/lib/auth-client";
import { AuthWizardProgress } from "@/components/auth/AuthWizardProgress";
import { OtpPinInput } from "@/components/auth/OtpPinInput";
import { DirectionalIcon } from "@/components/ui/Icon";

type Channel = { channel: "EMAIL" | "WHATSAPP"; destinationMasked: string };

const OTP_COOLDOWN_SECONDS = 60;
const OTP_VALIDITY_SECONDS = 300; // 5 minutes

function localizedOtpError(ar: boolean, code: string | undefined, phase: "send" | "verify"): string {
  switch (code) {
    case "RATE_LIMITED":
      return ar
        ? "تم تجاوز الحد الأقصى للمحاولات. يرجى الانتظار قليلاً."
        : "Trop de tentatives. Veuillez patienter avant de réessayer.";
    case "RESEND_COOLDOWN":
      return ar
        ? "الرجاء الانتظار قبل إعادة إرسال رمز جديد."
        : "Merci de patienter avant de renvoyer un nouveau code.";
    case "CHANNEL_NOT_AVAILABLE":
      return ar
        ? "قناة التحقق المحددة غير مفعلة لهذا الحساب."
        : "Ce canal de vérification n’est pas activé sur votre compte.";
    case "DELIVERY_FAILED":
      return ar
        ? "تعذر إرسال رمز التحقق حاليًا. حاول لاحقًا."
        : "L’envoi du code a échoué pour le moment. Réessayez dans un instant.";
    case "TOO_MANY_ATTEMPTS":
      return ar
        ? "تم تجاوز عدد المحاولات المسموح بها. اطلب رمزاً جديداً."
        : "Nombre maximal de tentatives atteint. Veuillez demander un nouveau code.";
    case "CHALLENGE_EXPIRED":
      return ar
        ? "انتهت صلاحية الرمز. اطلب رمزاً جديداً."
        : "Ce code a expiré. Demandez un nouveau code.";
    case "INVALID_CODE":
      return ar
        ? "رمز التحقق غير صحيح أو منتهي الصلاحية."
        : "Code de vérification incorrect ou expiré.";
    default:
      return phase === "send"
        ? ar
          ? "تعذر إرسال رمز التحقق."
          : "Échec de l’envoi du code de sécurité."
        : ar
        ? "فشل التحقق من الرمز."
        : "La validation du code a échoué.";
  }
}

export function VerificationChannelForm({
  locale,
  nextOverride,
  onBackToLogin,
  showSignOut = true,
}: {
  locale: Locale;
  nextOverride?: string;
  onBackToLogin?: () => void;
  showSignOut?: boolean;
}) {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [selected, setSelected] = useState<"EMAIL" | "WHATSAPP" | null>(null);
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState(OTP_VALIDITY_SECONDS);
  const router = useRouter();
  const search = useSearchParams();
  const ar = locale === "ar";
  const next = nextOverride || search.get("next") || `/${locale}/dashboard`;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const response = await fetch("/api/auth/assurance/channels", { cache: "no-store" });
        const payload = await response.json().catch(() => ({}));
        if (cancelled) return;
        const list = Array.isArray(payload.channels) ? (payload.channels as Channel[]) : [];
        setChannels(list);
        setSelected(list[0]?.channel ?? null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const interval = setInterval(() => setCooldown((val) => Math.max(0, val - 1)), 1000);
    return () => clearInterval(interval);
  }, [cooldown]);

  useEffect(() => {
    if (!challengeId) return;
    const interval = setInterval(() => {
      setRemainingSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [challengeId]);

  const selectedChannel = useMemo(
    () => channels.find((entry) => entry.channel === selected) ?? null,
    [channels, selected],
  );

  function formatCountdown(totalSec: number) {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  }

  async function sendOtp() {
    if (!selected || sending) return;
    setSending(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/assurance/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: selected }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (typeof payload.retryAfterSeconds === "number" && payload.retryAfterSeconds > 0) {
          setCooldown(payload.retryAfterSeconds);
        }
        setError(localizedOtpError(ar, payload.error, "send"));
        setSending(false);
        return;
      }
      setChallengeId(payload.challengeId);
      setCooldown(OTP_COOLDOWN_SECONDS);
      setRemainingSeconds(OTP_VALIDITY_SECONDS);
      setCode("");
      setSending(false);
    } catch {
      setError(localizedOtpError(ar, undefined, "send"));
      setSending(false);
    }
  }

  async function verifyOtp(overrideCode?: string) {
    const codeToVerify = overrideCode ?? code;
    if (!challengeId || sending) return;
    if (codeToVerify.length !== 6) {
      setError(
        ar ? "يرجى إدخال الرمز المكون من 6 أرقام." : "Veuillez saisir les 6 chiffres du code.",
      );
      if (typeof document !== "undefined") {
        document.getElementById("auth-otp-input")?.focus();
      }
      return;
    }
    setSending(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/assurance/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challengeId,
          code: codeToVerify,
          locale,
          next: nextOverride || search.get("next") || undefined,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(localizedOtpError(ar, payload.error, "verify"));
        setSending(false);
        return;
      }
      const destination = (typeof payload.redirectTo === "string" && payload.redirectTo) || next;
      router.replace(destination);
      router.refresh();
    } catch {
      setError(localizedOtpError(ar, undefined, "verify"));
      setSending(false);
    }
  }

  async function handleSwitchAccount() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await authClient.signOut();
    } catch {
      // Ignore network hiccup and force navigation back to login
    }
    if (onBackToLogin) {
      onBackToLogin();
      setSigningOut(false);
      router.refresh();
      return;
    }
    router.replace(`/${locale}/connexion`);
    router.refresh();
  }

  function handleBackToChannels() {
    setChallengeId(null);
    setCode("");
    setError(null);
  }

  if (loading) {
    return (
      <div className="w-full text-center py-16">
        <Loader2 className="w-8 h-8 animate-spin text-[var(--brand-primary)] mx-auto mb-4" />
        <p className="text-slate-500 text-sm font-medium">
          {ar ? "جارٍ استرداد خيارات الأمان..." : "Chargement des options de sécurité..."}
        </p>
      </div>
    );
  }

  if (!channels.length) {
    return (
      <div className="w-full space-y-4">
        <div role="alert" className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm flex items-start gap-3 shadow-xs">
          <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div className="flex-1 font-medium">
            {ar ? "لا توجد قناة تحقق متاحة لحسابك." : "Aucun canal de vérification disponible pour votre compte."}
          </div>
        </div>
        {showSignOut && (
          <button
            type="button"
            onClick={handleSwitchAccount}
            disabled={signingOut}
            className="text-xs font-semibold text-slate-600 hover:text-[var(--brand-primary)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <DirectionalIcon icon={LogOut} className="w-3.5 h-3.5" />
            <span>{ar ? "تسجيل الدخول بحساب آخر" : "Utiliser un autre compte"}</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="w-full" aria-busy={sending || signingOut}>
      <AuthWizardProgress
        currentStep={2}
        totalSteps={2}
        stepTitle={ar ? "تأكيد جلسة العمل الآمنة" : "Vérification de sécurité"}
        stepSubtitle={
          challengeId
            ? ar
              ? "أدخل رمز الأمان المكون من 6 أرقام للمتابعة."
              : "Saisissez le code de sécurité à 6 chiffres pour continuer."
            : ar
              ? "اختر وسيلة استلام الرمز المكون من 6 أرقام لتأكيد هويتك وتأمين حسابك."
              : "Choisissez un canal pour recevoir votre code à usage unique et sécuriser votre accès."
        }
        locale={locale}
      />

      {error ? (
        <div
          role="alert"
          className="mb-5 p-3.5 rounded-xl bg-red-50/80 border border-red-200 text-red-800 text-sm flex items-start gap-3 shadow-2xs"
        >
          <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div className="flex-1 font-medium">{error}</div>
        </div>
      ) : null}

      {!challengeId ? (
        <div className="space-y-6">
          <div className="space-y-3">
            <span className="block text-xs font-bold uppercase tracking-wider text-[var(--brand-primary)] mb-2">
              {ar ? "طريقة استلام رمز الأمان :" : "Mode d’envoi du code de sécurité :"}
            </span>

            <div
              className={`grid gap-3 ${channels.length > 1 ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"}`}
              role="radiogroup"
              aria-label={ar ? "قناة استلام رمز التحقق" : "Canal de réception"}
            >
              {channels.map((entry) => {
                const isEmail = entry.channel === "EMAIL";
                const isSelected = selected === entry.channel;
                return (
                  <button
                    type="button"
                    key={entry.channel}
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() => setSelected(entry.channel)}
                    className={`auth-channel-card p-4 rounded-2xl border-2 transition-all flex items-center gap-3.5 text-start cursor-pointer ${
                      isSelected
                        ? "is-selected border-[var(--brand-primary)] bg-white shadow-xs text-[var(--brand-primary)] ring-2 ring-[var(--brand-primary)]/10"
                        : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/50 text-slate-700"
                    }`}
                  >
                    <div
                      className={`channel-icon-wrap w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                        isSelected
                          ? "bg-[var(--brand-primary)] text-white"
                          : isEmail
                            ? "bg-[var(--brand-gold-soft)] text-[var(--brand-primary)]"
                            : "bg-emerald-50 text-emerald-700"
                      }`}
                    >
                      {isEmail ? <Mail className="w-5 h-5" /> : <MessageSquare className="w-5 h-5" />}
                    </div>
                    <div className="channel-info flex-1 min-w-0">
                      <div className="text-sm font-bold leading-tight">
                        {isEmail ? (ar ? "البريد الإلكتروني" : "Email sécurisé") : "WhatsApp"}
                      </div>
                      <div className="text-xs text-slate-600 truncate mt-1">
                        <bdi dir="ltr">{entry.destinationMasked}</bdi>
                      </div>
                    </div>
                    {isSelected && (
                      <CheckCircle2 className="w-5 h-5 text-[var(--brand-primary)] shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={sendOtp}
            disabled={!selected || sending || cooldown > 0}
            className="w-full h-12 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-xs transition-all active:scale-[0.99] disabled:opacity-50 cursor-pointer"
          >
            {sending ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{ar ? "جارٍ إرسال الرمز..." : "Envoi du code..."}</span>
              </>
            ) : (
              <>
                <span>{ar ? "إرسال رمز التحقق" : "Envoyer le code de vérification"}</span>
                <DirectionalIcon icon={ArrowRight} className="w-4 h-4" />
              </>
            )}
          </button>

          {showSignOut && (
            <div className="pt-1 flex justify-center">
              <button
                type="button"
                onClick={handleSwitchAccount}
                disabled={signingOut || sending}
                className="text-xs font-semibold text-slate-600 hover:text-[var(--brand-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <DirectionalIcon icon={LogOut} className="w-3.5 h-3.5" />
                <span>{ar ? "استخدام حساب آخر" : "Utiliser un autre compte"}</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          <div className="rounded-2xl p-3 sm:p-5 bg-slate-50/70 border border-slate-200/90 shadow-2xs">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span className="inline-flex flex-wrap items-center gap-1.5 font-medium min-w-0">
                {selectedChannel?.channel === "EMAIL" ? (
                  <Mail className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0" />
                ) : (
                  <MessageSquare className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                )}
                <span>{ar ? "تم إرسال الرمز إلى" : "Code envoyé à"}</span>
                <bdi dir="ltr" className="font-semibold text-[var(--brand-primary)] break-all">
                  {selectedChannel?.destinationMasked}
                </bdi>
              </span>
            </div>

            <div className="my-2">
              <OtpPinInput
                value={code}
                onChange={setCode}
                onComplete={(completedCode) => verifyOtp(completedCode)}
                disabled={sending}
                hasError={Boolean(error)}
                autoFocus
                id="auth-otp-input"
                ariaLabel={ar ? "رمز التحقق السري" : "Code de vérification à 6 chiffres"}
                digitLabel={ar ? "الرقم" : "Chiffre"}
              />
            </div>

            <div className="mt-4 pt-3.5 border-t border-slate-200/70 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 text-[11px] min-[360px]:text-xs">
              <span className="auth-otp-badge otp-countdown-inline inline-flex items-center gap-1 font-medium text-slate-700 tabular-nums">
                <ShieldCheck className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0" aria-hidden="true" />
                <span>
                  {remainingSeconds > 0
                    ? ar
                      ? `ينتهي خلال ${formatCountdown(remainingSeconds)}`
                      : `Expire dans ${formatCountdown(remainingSeconds)}`
                    : ar
                      ? "انتهى الوقت"
                      : "Expiré"}
                </span>
              </span>

              <button
                type="button"
                onClick={sendOtp}
                disabled={sending || cooldown > 0}
                className="font-semibold text-[var(--brand-primary)] hover:underline disabled:text-slate-600 disabled:no-underline inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCw className={`w-3.5 h-3.5 ${cooldown > 0 ? "" : "hover:rotate-180 transition-transform"}`} aria-hidden="true" />
                <span className="tabular-nums">
                  {cooldown > 0
                    ? ar
                      ? `إعادة الإرسال (${cooldown} ث)`
                      : `Renvoyer le code (${cooldown}s)`
                    : ar
                      ? "إعادة إرسال الرمز"
                      : "Renvoyer le code"}
                </span>
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => verifyOtp()}
            disabled={sending}
            className="w-full h-12 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-xs transition-all active:scale-[0.99] disabled:opacity-70 cursor-pointer"
          >
            {sending ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{ar ? "جارٍ التحقق..." : "Vérification en cours..."}</span>
              </>
            ) : (
              <>
                <span>{ar ? "تأكيد الرمز والمتابعة" : "Confirmer et accéder"}</span>
                <DirectionalIcon icon={ArrowRight} className="w-4 h-4" />
              </>
            )}
          </button>

          <div className="pt-1 flex justify-center text-xs">
            <button
              type="button"
              onClick={handleBackToChannels}
              disabled={sending}
              className="auth-link-btn text-slate-600 hover:text-[var(--brand-primary)] inline-flex items-center gap-1.5 font-semibold transition-colors cursor-pointer"
            >
              <DirectionalIcon icon={ArrowLeft} className="w-3.5 h-3.5" />
              <span>{ar ? "تغيير وسيلة الاستلام" : "Changer de canal"}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
