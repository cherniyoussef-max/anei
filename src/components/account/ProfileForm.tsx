"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/lib/auth/password-policy";
import type { Locale } from "@/types";

export function ProfileForm({
  locale,
  name,
}: {
  locale: Locale;
  name: string;
  image?: string | null;
}) {
  const ar = locale === "ar";
  const router = useRouter();
  const [state, setState] = useState<"idle" | "saving" | "done" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState("");

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setState("saving");
    setErrorMsg("");
    const f = new FormData(e.currentTarget);
    const nextName = String(f.get("name") ?? "").trim();
    if (nextName.length < 2) {
      setState("error");
      setErrorMsg(ar ? "يجب أن يتكون الاسم من حرفين على الأقل." : "Le nom doit contenir au moins 2 caractères.");
      return;
    }
    const result = await authClient.updateUser({ name: nextName });
    if (result.error) {
      setState("error");
      setErrorMsg(ar ? "تعذر حفظ التعديلات. حاول مجددًا." : "Enregistrement impossible. Veuillez réessayer.");
      return;
    }
    setState("done");
    router.refresh();
  }

  return (
    <form className="space-y-4" onSubmit={submit} aria-busy={state === "saving"}>
      <div>
        <label htmlFor="profile-display-name" className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1.5">
          {ar ? "الاسم الكامل" : "Nom complet"}
        </label>
        <input
          id="profile-display-name"
          name="name"
          defaultValue={name}
          minLength={2}
          maxLength={120}
          required
          className="w-full max-w-md min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)] transition-colors"
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={state === "saving"}
          className="min-h-[44px] py-2.5 px-5 bg-[#082D55] hover:bg-[#0E3B6C] text-white text-xs font-bold rounded-xl shadow-xs transition-colors disabled:opacity-50"
        >
          {state === "saving"
            ? ar ? "جارٍ الحفظ..." : "Enregistrement..."
            : ar ? "حفظ الاسم" : "Enregistrer les modifications"}
        </button>
        {state === "done" ? (
          <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-lg" role="status">
            {ar ? "تم حفظ التعديلات بنجاح." : "Modifications enregistrées avec succès."}
          </span>
        ) : state === "error" ? (
          <span className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-3 py-1.5 rounded-lg" role="alert">
            {errorMsg || (ar ? "تعذر الحفظ." : "Enregistrement impossible.")}
          </span>
        ) : null}
      </div>
    </form>
  );
}

export function ChangePasswordForm({ locale }: { locale: Locale }) {
  const ar = locale === "ar";
  const [state, setState] = useState<"idle" | "saving" | "done" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState("");

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setState("saving");
    setErrorMsg("");
    const f = new FormData(e.currentTarget);
    const currentPassword = String(f.get("currentPassword") ?? "");
    const newPassword = String(f.get("newPassword") ?? "");
    const confirm = String(f.get("confirm") ?? "");

    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setState("error");
      setErrorMsg(ar ? `يجب أن تتكون كلمة المرور الجديدة من ${MIN_PASSWORD_LENGTH} حرفًا على الأقل.` : `Le nouveau mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères.`);
      return;
    }
    if (newPassword !== confirm) {
      setState("error");
      setErrorMsg(ar ? "كلمتا المرور غير متطابقتين." : "Les deux mots de passe ne correspondent pas.");
      return;
    }

    const result = await authClient.changePassword({
      currentPassword,
      newPassword,
      revokeOtherSessions: true,
    });

    if (result.error) {
      setState("error");
      setErrorMsg(ar ? "تعذر تغيير كلمة المرور. تحقق من كلمة المرور الحالية." : "Impossible de modifier le mot de passe. Vérifiez votre mot de passe actuel.");
      return;
    }

    setState("done");
    e.currentTarget.reset();
  }

  return (
    <form className="account-form min-w-0 w-full max-w-full" onSubmit={submit} aria-busy={state === "saving"}>
      <label htmlFor="sec-current-password" className="min-w-0 w-full">
        <span>{ar ? "كلمة المرور الحالية" : "Mot de passe actuel"}</span>
        <input id="sec-current-password" name="currentPassword" type="password" autoComplete="current-password" required className="min-w-0 w-full max-w-full" />
      </label>
      <label htmlFor="sec-new-password" className="min-w-0 w-full">
        <span>{ar ? `كلمة المرور الجديدة (${MIN_PASSWORD_LENGTH} حرفًا على الأقل)` : `Nouveau mot de passe (${MIN_PASSWORD_LENGTH} caractères min.)`}</span>
        <input id="sec-new-password" name="newPassword" type="password" minLength={MIN_PASSWORD_LENGTH} maxLength={MAX_PASSWORD_LENGTH} autoComplete="new-password" required className="min-w-0 w-full max-w-full" />
      </label>
      <label htmlFor="sec-confirm-password" className="min-w-0 w-full">
        <span>{ar ? "تأكيد كلمة المرور" : "Confirmation"}</span>
        <input id="sec-confirm-password" name="confirm" type="password" minLength={MIN_PASSWORD_LENGTH} maxLength={MAX_PASSWORD_LENGTH} autoComplete="new-password" required className="min-w-0 w-full max-w-full" />
      </label>
      <button className="btn btn-secondary min-h-[44px] w-full sm:w-auto" type="submit" disabled={state === "saving"}>
        {state === "saving"
          ? ar ? "جارٍ التحديث..." : "Mise à jour..."
          : ar ? "تغيير كلمة المرور" : "Changer le mot de passe"}
      </button>
      {state === "done" ? (
        <span className="success-inline text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-lg" role="status">
          {ar ? "تم تغيير كلمة المرور وإغلاق الجلسات الأخرى." : "Mot de passe modifié, autres sessions révoquées."}
        </span>
      ) : state === "error" ? (
        <span className="form-error text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-3 py-2 rounded-lg" role="alert">
          {errorMsg}
        </span>
      ) : null}
    </form>
  );
}
