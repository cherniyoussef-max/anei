"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { normalizeWhatsAppPhone } from "@/server/whatsapp/phone";

type Stage = { id: string; name: string };
type Member = { userId: string; role: string };
type Tag = { id: string; name: string };

export function AdminCrmContactActions({
  organizationId,
  contactId,
  status,
  linkedUserId,
  assignedToUserId,
  currentStageId,
  stages,
  members,
  tags,
  contactTags,
  phone = null,
  whatsappOptIn = false,
  whatsappOptInPhone = null,
  whatsappOptOutAt = null,
  whatsappSuppressed = false,
  locale,
}: {
  organizationId: string;
  contactId: string;
  status: string;
  linkedUserId: string | null;
  assignedToUserId: string | null;
  currentStageId: string | null;
  stages: Stage[];
  members: Member[];
  tags: Tag[];
  contactTags: Tag[];
  phone?: string | null;
  whatsappOptIn?: boolean;
  whatsappOptInPhone?: string | null;
  whatsappOptOutAt?: string | null;
  whatsappSuppressed?: boolean;
  locale: string;
}) {
  const router = useRouter();
  const ar = locale === "ar";
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [linkUserId, setLinkUserId] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [selectedTag, setSelectedTag] = useState(tags[0]?.id ?? "");

  async function call(url: string, method: string, body: Record<string, unknown>, key: string) {
    setSaving(key);
    setError(null);
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setSaving(null);
    if (!res.ok) {
      setError(ar ? "فشلت العملية." : "Échec de l’opération.");
      return false;
    }
    router.refresh();
    return true;
  }

  const attachedTagIds = new Set(contactTags.map((t) => t.id));
  const availableTags = tags.filter((t) => !attachedTagIds.has(t.id));

  const normalizedPhone = normalizeWhatsAppPhone(phone);
  const consentedPhone = normalizeWhatsAppPhone(whatsappOptInPhone);
  const isPhoneBound =
    whatsappOptIn &&
    !whatsappSuppressed &&
    !whatsappOptOutAt &&
    normalizedPhone !== null &&
    consentedPhone !== null &&
    normalizedPhone === consentedPhone;
  const isConsentEligible = status === "ACTIVE" && isPhoneBound;
  const isUnboundHistorical = whatsappOptIn && !whatsappSuppressed && !whatsappOptOutAt && !isPhoneBound;

  const consentStatusText = whatsappSuppressed
    ? ar
      ? "محظور/موقوف يدويًا"
      : "Supprimé / liste d’exclusion"
    : whatsappOptOutAt
      ? ar
        ? "تم سحب الموافقة (Opt-out مسجّل)"
        : "Désabonné (Opt-out enregistré)"
      : isConsentEligible && consentedPhone
        ? ar
          ? `موافقة مؤهلة للإرسال مسجّلة للرقم ‎+${consentedPhone}`
          : `Consentement éligible enregistré pour +${consentedPhone}`
        : isPhoneBound && status !== "ACTIVE"
          ? ar
            ? "جهة الاتصال مؤرشفة — غير مؤهلة للإرسال"
            : "Contact archivé — non éligible à l’envoi"
          : isUnboundHistorical
            ? normalizedPhone
              ? ar
                ? `موافقة تاريخية غير مرتبطة بالرقم الحالي ‎+${normalizedPhone} — غير مؤهلة للإرسال، يلزم تأكيد جديد`
                : `Consentement historique non lié au numéro actuel (+${normalizedPhone}) — non éligible, confirmation requise`
              : ar
                ? "موافقة تاريخية غير مكتملة — رقم واتساب مفقود أو غير صالح"
                : "Consentement historique incomplet — numéro WhatsApp manquant ou invalide"
            : normalizedPhone
              ? ar
                ? `غير موافق (الرقم الحالي: ‎+${normalizedPhone})`
                : `Non consenti (numéro actuel : +${normalizedPhone})`
              : ar
                ? "غير موافق (لا يوجد رقم واتساب صالح)"
                : "Non consenti (aucun numéro WhatsApp valide)";

  return (
    <div className="admin-list admin-contact-actions-list">
      <article>
        <div><strong>{ar ? "الحالة" : "Statut"}</strong><small>{status}</small></div>
        <button type="button" className="btn btn-ghost btn-sm" disabled={saving === "status"}
          onClick={() => call(`/api/admin/crm/contacts/${contactId}/${status === "ACTIVE" ? "archive" : "restore"}`, "POST", { organizationId }, "status")}>
          {status === "ACTIVE" ? (ar ? "أرشفة" : "Archiver") : (ar ? "استعادة" : "Restaurer")}
        </button>
      </article>

      <article id="crm-whatsapp-consent">
        <div>
          <strong>{ar ? "موافقة واتساب التسويقية/الآلية" : "Consentement WhatsApp (diffusions & automatisations)"}</strong>
          <small>{consentStatusText}</small>
          <small className="admin-muted-copy">
            {ar
              ? "تصريح المشغّل — التفعيل اليدوي يسجّل إفادة المسؤول للرقم الموحّد الحالي ولا يثبت وحده موافقة المستخدم."
              : "Déclaration opérateur — l’activation manuelle enregistre l’attestation de l’administrateur pour le numéro normalisé actuel."}
          </small>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {!isPhoneBound ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={saving === "wa-consent" || normalizedPhone === null}
              onClick={() =>
                call(
                  `/api/admin/crm/contacts/${contactId}`,
                  "PATCH",
                  { organizationId, whatsappOptIn: true },
                  "wa-consent",
                )
              }
            >
              {isUnboundHistorical
                ? ar
                  ? "تأكيد الموافقة لهذا الرقم"
                  : "Confirmer pour ce numéro"
                : ar
                  ? "تسجيل الموافقة"
                  : "Enregistrer le consentement"}
            </button>
          ) : null}
          {whatsappOptIn ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={saving === "wa-revoke"}
              onClick={() =>
                call(
                  `/api/admin/crm/contacts/${contactId}`,
                  "PATCH",
                  { organizationId, whatsappOptIn: false },
                  "wa-revoke",
                )
              }
            >
              {ar ? "سحب الموافقة" : "Retirer le consentement"}
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={saving === "wa-suppress"}
            onClick={() =>
              call(
                `/api/admin/crm/contacts/${contactId}`,
                "PATCH",
                { organizationId, whatsappSuppressed: !whatsappSuppressed },
                "wa-suppress",
              )
            }
          >
            {whatsappSuppressed
              ? ar ? "رفع الحظر" : "Lever la suppression"
              : ar ? "حظر الإرسال" : "Supprimer des envois"}
          </button>
        </div>
      </article>

      <article>
        <div><strong>{ar ? "المسؤول" : "Assigné à"}</strong></div>
        <select defaultValue={assignedToUserId ?? ""} disabled={saving === "assign"}
          onChange={(e) => call(`/api/admin/crm/contacts/${contactId}/assign`, "POST", { organizationId, assignedToUserId: e.target.value || null }, "assign")}>
          <option value="">{ar ? "بدون" : "Non assigné"}</option>
          {members.map((m) => <option key={m.userId} value={m.userId}>{m.userId} ({m.role})</option>)}
        </select>
      </article>

      <article>
        <div><strong>{ar ? "مرحلة المسار" : "Étape du pipeline"}</strong></div>
        <select defaultValue={currentStageId ?? ""} disabled={saving === "stage" || !stages.length}
          onChange={(e) => e.target.value && call(`/api/admin/crm/contacts/${contactId}/stage`, "POST", { organizationId, stageId: e.target.value }, "stage")}>
          <option value="">{ar ? "بدون مرحلة" : "Aucune étape"}</option>
          {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </article>

      <article>
        <div><strong>{ar ? "الحساب المرتبط" : "Compte lié"}</strong><small>{linkedUserId ?? (ar ? "غير مرتبط" : "Non lié")}</small></div>
        {linkedUserId ? (
          <button type="button" className="btn btn-ghost btn-sm" disabled={saving === "link"}
            onClick={() => call(`/api/admin/crm/contacts/${contactId}/link`, "DELETE", { organizationId }, "link")}>
            {ar ? "إلغاء الربط" : "Délier"}
          </button>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); call(`/api/admin/crm/contacts/${contactId}/link`, "POST", { organizationId, linkedUserId: linkUserId }, "link").then((ok) => ok && setLinkUserId("")); }}
            style={{ display: "flex", gap: 8, flexWrap: "wrap", maxWidth: "100%" }}>
            <input required placeholder={ar ? "معرف المستخدم" : "ID utilisateur"} value={linkUserId} onChange={(e) => setLinkUserId(e.target.value)} style={{ minWidth: 0, flex: "1 1 160px", maxWidth: "100%" }} />
            <button type="submit" className="btn btn-primary btn-sm" disabled={saving === "link"}>{ar ? "ربط" : "Lier"}</button>
          </form>
        )}
      </article>

      <article>
        <div><strong>{ar ? "الوسوم" : "Tags"}</strong></div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", maxWidth: "100%" }}>
          {contactTags.map((t) => (
            <span key={t.id} className="admin-provider">
              {t.name}{" "}
              <button type="button" className="btn btn-ghost btn-sm" disabled={saving === `detag-${t.id}`}
                onClick={() => call(`/api/admin/crm/contacts/${contactId}/tags/${t.id}`, "DELETE", { organizationId }, `detag-${t.id}`)}>
                ×
              </button>
            </span>
          ))}
        </div>
        {availableTags.length ? (
          <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap", maxWidth: "100%" }}>
            <select value={selectedTag} onChange={(e) => setSelectedTag(e.target.value)} style={{ minWidth: 0, flex: "1 1 160px", maxWidth: "100%" }}>
              {availableTags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <button type="button" className="btn btn-primary btn-sm" disabled={saving === "tag" || !selectedTag}
              onClick={() => call(`/api/admin/crm/contacts/${contactId}/tags`, "POST", { organizationId, tagId: selectedTag }, "tag")}>
              {ar ? "إضافة" : "Ajouter"}
            </button>
          </div>
        ) : null}
      </article>

      <article>
        <div><strong>{ar ? "ملاحظة جديدة" : "Nouvelle note"}</strong></div>
        <form onSubmit={(e) => { e.preventDefault(); call(`/api/admin/crm/contacts/${contactId}/notes`, "POST", { organizationId, body: noteBody }, "note").then((ok) => ok && setNoteBody("")); }}>
          <textarea required value={noteBody} onChange={(e) => setNoteBody(e.target.value)} rows={3} style={{ width: "100%" }} />
          <button type="submit" className="btn btn-primary btn-sm" disabled={saving === "note"}>{ar ? "إضافة ملاحظة" : "Ajouter la note"}</button>
        </form>
      </article>

      {error ? <p className="admin-error">{error}</p> : null}
    </div>
  );
}
