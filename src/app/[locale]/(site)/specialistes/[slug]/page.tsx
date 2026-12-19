import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasActivePersona } from "@/server/queries/personas";
import { getSession } from "@/server/auth/session";
import { getLinkedStudentsForParent } from "@/server/queries/relationships";
import { getSpecialistByIdOrSlug } from "@/server/queries/catalog";
import { computeFreeSlots } from "@/server/practitioners/profile";
import { addDaysIso, getTunisNowParts } from "@/server/practitioners/availability-math";
import { getPractitionerPublicStatus } from "@/server/practitioner-applications/public";
import { listCompletedTracks } from "@/server/tracks/public";
import { isLocale } from "@/lib/i18n";
import { formatAccessiblePrice, formatCityGovernorate, getInitials } from "@/lib/formatters";
import {
  computeBookingAmounts,
  getBookingCommissionPercent,
  resolveSpecialistBaseMillimes,
} from "@/lib/booking-pricing";
import { getSpecialistCategoryMeta } from "@/lib/specialist-categories";
import { localizeDomain, localizeMethod } from "@/lib/arabic-locale";
import { PractitionerProfileView } from "@/components/practitioners/PractitionerProfileView";
import "../../avs/avs.css";
import "../specialistes.css";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale, slug } = await params;
  const profile = await getSpecialistByIdOrSlug(slug);
  if (!profile) return { title: "Spécialiste introuvable | ANEI" };

  const ar = locale === "ar";
  const catMeta = getSpecialistCategoryMeta(profile.category);
  const specialty = ar ? catMeta.labelAr : catMeta.labelFr;
  return {
    title: `${profile.displayName} - ${specialty} à ${ar ? profile.cityAr : profile.cityFr} | ANEI`,
    description: ar
      ? `الملف المهني للأخصائي(ة) ${profile.displayName} (${specialty}) في ${profile.cityAr}. حجز موعد بالعيادة أو استشارة عن بعد.`
      : `Consultez le profil de ${profile.displayName}, ${specialty} à ${profile.cityFr}. Prenez rendez-vous en cabinet ou en téléconsultation.`,
  };
}

export default async function SpecialistDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<{ mode?: string; date?: string; slot?: string; book?: string }>;
}) {
  const [{ locale, slug }, query] = await Promise.all([params, searchParams]);
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const en = locale === "en";

  const profile = await getSpecialistByIdOrSlug(slug);
  if (!profile) notFound();

  const catMeta = getSpecialistCategoryMeta(profile.category);
  const disciplineLabel = ar ? catMeta.labelAr : catMeta.labelFr;
  const bio = ar ? profile.bioAr || catMeta.descriptionAr : profile.bioFr || catMeta.descriptionFr;
  const inPersonMillimes = resolveSpecialistBaseMillimes(profile, "IN_PERSON");
  const onlineMillimes = resolveSpecialistBaseMillimes(profile, "ONLINE");
  const durationMinutes = profile.consultationDurationMinutes || catMeta.defaultDurationMinutes || 45;
  const initials = getInitials(profile.displayName, locale, "SP");

  const [isSpecialistActive, practitionerStatus, completedTracks, session] = await Promise.all([
    profile.userId ? hasActivePersona(profile.userId, "SPECIALIST") : Promise.resolve(false),
    profile.userId ? getPractitionerPublicStatus(profile.userId) : Promise.resolve(null),
    profile.userId ? listCompletedTracks(profile.userId) : Promise.resolve([]),
    getSession(),
  ]);

  const { dateIso: tunisToday } = getTunisNowParts();
  const [linkedChildrenRows, freeSlots] = await Promise.all([
    session?.user ? getLinkedStudentsForParent(session.user.id) : [],
    isSpecialistActive && profile.availabilityStatusLabel !== "UNAVAILABLE"
      ? computeFreeSlots(profile.id, addDaysIso(tunisToday, 1), addDaysIso(tunisToday, 14))
      : [],
  ]);
  const linkedChildren = linkedChildrenRows.map(({ student }) => ({
    id: student.id,
    name: student.name,
  }));

  const nextAvailableSlot = freeSlots[0] ?? null;

  const isCertified = profile.certified && profile.verificationStatus === "CERTIFIED_ACTIVE";
  const cityLine = ar
    ? formatCityGovernorate(profile.cityAr, profile.governorateAr)
    : formatCityGovernorate(profile.cityFr, profile.governorateFr);
  const durationLine = ar
    ? `${durationMinutes} دقيقة / جلسة`
    : en
      ? `${durationMinutes} min / session`
      : `${durationMinutes} min / séance`;

  const helpItems = [
    ...(profile.interventionDomains ?? []),
    ...(profile.subSpecialties ?? []),
  ].map((item) => localizeDomain(item, locale));

  const methodTags = (profile.pedagogicalMethods ?? []).map((m) => localizeMethod(m, locale));
  const credentials = [
    {
      label: ar ? "الشهادة الجامعية" : en ? "University degree" : "Diplôme universitaire",
      value: profile.universityDegree || profile.qualification || (ar ? "ممارس معتمد" : "Praticien diplômé"),
    },
    ...(profile.licenseOrOrderNumber
      ? [
          {
            label: ar ? "رقم التسجيل بالعمادة / الاعتماد" : en ? "License number" : "N° Ordre / Agrément",
            value: profile.licenseOrOrderNumber,
            mono: true,
          },
        ]
      : []),
  ];

  const commissionPercent = getBookingCommissionPercent(true);
  const inPersonPricing = computeBookingAmounts(inPersonMillimes, commissionPercent);
  const onlinePricing = computeBookingAmounts(onlineMillimes, commissionPercent);
  const modalities = profile.acceptedModalities || "BOTH";
  const pricingItems: Array<{ label: string; priceText: string; note: string }> = [];
  if (modalities !== "ONLINE_ONLY") {
    const inPersonTotalText = formatAccessiblePrice(inPersonPricing.totalAmountMillimes, locale);
    pricingItems.push({
      label: ar ? "استشارة حضورية (بالعيادة)" : en ? "In-person consultation" : "Au cabinet (Présentiel)",
      priceText: formatAccessiblePrice(inPersonMillimes, locale),
      note: ar
        ? `+ ${commissionPercent}% رسوم المنصة · الإجمالي ${inPersonTotalText} (دفع إلكتروني مؤمّن عبر ClicToPay).`
        : en
          ? `+ ${commissionPercent}% platform fee · Total ${inPersonTotalText} via ClicToPay.`
          : `+ ${commissionPercent}% frais de plateforme · Total ${inPersonTotalText} via ClicToPay.`,
    });
  }
  if (modalities !== "IN_PERSON_ONLY") {
    const onlineTotalText = formatAccessiblePrice(onlinePricing.totalAmountMillimes, locale);
    pricingItems.push({
      label: ar ? "استشارة مرئية (عن بعد)" : en ? "Online consultation" : "Téléconsultation (Visio)",
      priceText: formatAccessiblePrice(onlineMillimes, locale),
      note: ar
        ? `+ ${commissionPercent}% رسوم المنصة · الإجمالي ${onlineTotalText} (جلسة مرئية · ClicToPay).`
        : en
          ? `+ ${commissionPercent}% platform fee · Total ${onlineTotalText} (video session via ClicToPay).`
          : `+ ${commissionPercent}% frais de plateforme · Total ${onlineTotalText} (visioconférence · ClicToPay).`,
    });
  }

  return (
    <PractitionerProfileView
      locale={locale}
      breadcrumbs={[
        { label: ar ? "الرئيسية" : en ? "Home" : "Accueil", href: `/${locale}` },
        { label: ar ? "دليل الأخصائيين" : en ? "Specialists" : "Spécialistes", href: `/${locale}/specialistes` },
        { label: profile.displayName },
      ]}
      header={{
        name: profile.displayName,
        initials,
        image: profile.image,
        disciplineLabel,
        isCertified,
        certifiedLabel: ar ? "أخصائي معتمد ANEI" : en ? "ANEI Certified" : "Praticien Agréé ANEI",
        cityLine,
        metaLine: durationLine,
        rating: profile.rating,
        reviewCount: profile.reviewCount,
        practitionerStatus,
        completedTracks,
        contactBandTitle: ar ? "معلومات الاتصال بالعيادة" : en ? "Practice contact" : "Contact du cabinet",
        contactPhone: profile.showPhonePublicly ? profile.contactPhone : null,
        whatsappPhone: profile.showPhonePublicly ? profile.whatsappPhone : null,
      }}
      sections={{
        about: {
          title: ar ? "نبذة عن الأخصائي والنهج العلاجي" : en ? "About & Clinical approach" : "Présentation & Approche",
          body: bio,
        },
        whatTheyHelpWith: {
          title: ar ? "مجالات التدخل والاحتياجات المشمولة" : en ? "Areas of support" : "Ce que le praticien accompagne",
          summary: ar ? profile.specialtyAr : profile.specialtyFr,
          items: Array.from(new Set(helpItems)),
        },
        methodsAndQualifications: {
          title: ar ? "المؤهلات والأساليب المعتمدة" : en ? "Qualifications & Methods" : "Méthodes & Qualifications",
          credentials,
          tags: Array.from(new Set(methodTags)),
        },
        whereTheyWork: {
          title: ar ? "مقر الممارسة وصيغ الاستشارة" : en ? "Practice location" : "Lieu d’exercice",
          placeName: profile.workplaceName,
          address:
            profile.workplaceAddress ||
            (ar ? `${profile.cityAr}، ${profile.governorateAr}، تونس` : `${profile.cityFr}, ${profile.governorateFr}, Tunisie`),
          zoneText: profile.availableLocationsText,
          modalitiesText:
            modalities === "ONLINE_ONLY"
              ? ar
                ? "استشارات عن بعد فقط"
                : "Téléconsultation uniquement"
              : modalities === "IN_PERSON_ONLY"
                ? ar
                  ? "استشارات حضورية بالعيادة فقط"
                  : "Consultations au cabinet uniquement"
                : ar
                  ? "استشارات حضورية بالعيادة وعن بعد"
                  : "Consultations au cabinet et en ligne",
        },
        pricing: {
          title: ar ? "التسعير والدفع الإلكتروني" : en ? "Fees & Online payment" : "Tarifs & Paiement en ligne",
          badgeLabel: ar ? "دفع مؤمّن عبر ClicToPay" : "Paiement sécurisé ClicToPay",
          cancellationNotice: ar
            ? "إلغاء مجاني (100٪) قبل 24 ساعة من الموعد أو قبل تأكيد المختص؛ يُحتفظ بـ 50٪ في حال الإلغاء قبل أقل من 24 ساعة لموعد مؤكد."
            : en
              ? "Free cancellation (100%) up to 24h before start or before confirmation; 50% kept under 24h on confirmed bookings."
              : "Annulation gratuite (100 %) jusqu'à 24h avant le rendez-vous ou avant confirmation ; 50 % retenus à moins de 24h si confirmé.",
          items: pricingItems,
        },
      }}
      bookingProps={{
        locale,
        freeSlots,
        nextAvailableSlot,
        linkedChildren,
        initialSelection: {
          mode: query.mode,
          date: query.date,
          slot: query.slot,
          book: query.book,
        },
        specialist: { inPersonMillimes, onlineMillimes, durationMinutes, commissionPercent },
        avs: {
          id: profile.id,
          name: profile.displayName,
          specialty: disciplineLabel,
          city: ar ? profile.cityAr : profile.cityFr,
          governorate: ar ? profile.governorateAr : profile.governorateFr,
          initials,
          phone: profile.showPhonePublicly ? profile.contactPhone : null,
          availabilityStatusLabel: isSpecialistActive ? profile.availabilityStatusLabel : "UNAVAILABLE",
          acceptedModalities: profile.acceptedModalities,
          availableLocationsText: profile.availableLocationsText,
          weeklySchedule: profile.weeklySchedule as Record<string, { enabled: boolean; slots: string[] }>,
        },
      }}
    />
  );
}
