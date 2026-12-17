import type { Locale } from "@/types";

const KNOWN_NOTIFICATION_TITLES: Record<string, { fr: string; ar: string }> = {
  booking_requested: {
    fr: "Nouvelle demande de rendez-vous",
    ar: "طلب موعد جديد",
  },
  booking_status: {
    fr: "Mise à jour de votre rendez-vous",
    ar: "تحديث بخصوص موعدك",
  },
  CARE_REQUEST_RECEIVED: {
    fr: "Nouvelle demande de suivi",
    ar: "طلب متابعة جديد",
  },
  CARE_REQUEST_ACCEPTED: {
    fr: "Demande de suivi acceptée",
    ar: "تم قبول طلب المتابعة",
  },
  CARE_REQUEST_DECLINED: {
    fr: "Demande de suivi refusée",
    ar: "تم رفض طلب المتابعة",
  },
  CARE_RELATIONSHIP_ENDED: {
    fr: "Suivi clôturé",
    ar: "تم إنهاء المتابعة",
  },
  CARE_NOTE_SHARED: {
    fr: "Nouvelle note partagée",
    ar: "ملاحظة جديدة مشتركة",
  },
  CARE_NOTE_ADDENDUM: {
    fr: "Complément de note partagé",
    ar: "إضافة جديدة للملاحظة",
  },
  CARE_DOCUMENT_SHARED: {
    fr: "Nouveau document partagé",
    ar: "مستند جديد مشترك",
  },
  CARE_MESSAGE_RECEIVED: {
    fr: "Nouveau message",
    ar: "رسالة جديدة",
  },
  TRACK_COMPLETED: {
    fr: "Félicitations ! Parcours professionnel complété",
    ar: "تهانينا! اكتمل مسارك المهني",
  },
  course_discussion_reply: {
    fr: "Nouvelle réponse à votre question",
    ar: "رد جديد على سؤالك",
  },
  webinar_access_granted: {
    fr: "Votre place au webinaire est validée !",
    ar: "تم تأكيد تسجيلك في الندوة",
  },
  practitioner_application_approved: {
    fr: "Agrément ANEI approuvé",
    ar: "تهانينا! تم قبول اعتمادكم",
  },
  practitioner_application_rejected: {
    fr: "Décision sur votre candidature",
    ar: "نتيجة ملف الترشح",
  },
  practitioner_approval_suspended: {
    fr: "Agrément suspendu",
    ar: "تعليق الاعتماد المهني",
  },
  refund: {
    fr: "Remboursement effectué",
    ar: "تم تنفيذ استرداد مالي",
  },
  purchase: {
    fr: "Mise à jour de paiement",
    ar: "تحديث بخصوص الدفع",
  },
};

const BOOKING_STATUS_TITLES: Array<{ fr: string; ar: string }> = [
  { fr: "Rendez-vous confirmé", ar: "تم تأكيد الموعد" },
  { fr: "Demande de rendez-vous refusée", ar: "تم رفض طلب الموعد" },
  { fr: "Rendez-vous terminé", ar: "اكتمل الموعد" },
];

export function localizeNotificationTitle(
  type: string | null | undefined,
  storedTitle: string,
  locale: Locale,
): string {
  if (type === "booking_status") {
    const matched = BOOKING_STATUS_TITLES.find(
      (entry) => entry.fr === storedTitle || entry.ar === storedTitle,
    );
    if (matched) return locale === "ar" ? matched.ar : matched.fr;
  }

  const entry = type ? KNOWN_NOTIFICATION_TITLES[type] : undefined;
  if (!entry) return storedTitle;
  return locale === "ar" ? entry.ar : entry.fr;
}

export function localizeNotificationHref(href: string | null | undefined, locale: Locale): string | null {
  if (!href) return null;
  return href.replace(/^\/(fr|ar|en)(?=\/|$)/, `/${locale}`);
}
