import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasActivePersona } from "@/server/queries/personas";
import { getSession } from "@/server/auth/session";
import { getLinkedStudentsForParent } from "@/server/queries/relationships";
import { getAvsByIdOrSlug } from "@/server/queries/catalog";
import { getAvsCertificationProof } from "@/server/services/avs-certification-engine";
import { computeFreeSlots } from "@/server/practitioners/profile";
import { addDaysIso, getTunisNowParts } from "@/server/practitioners/availability-math";
import { getPractitionerPublicStatus } from "@/server/practitioner-applications/public";
import { listCompletedTracks } from "@/server/tracks/public";
import { avsProfiles as avsTranslations } from "@/lib/data";
import { formatDate, isLocale } from "@/lib/i18n";
import { formatAccessiblePrice, formatCityGovernorate, getInitials } from "@/lib/formatters";
import {
  localizeAvsName,
  localizeDomain,
  localizeMethod,
} from "@/lib/arabic-locale";
import { PractitionerProfileView } from "@/components/practitioners/PractitionerProfileView";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}): Promise<Metadata> {
  const { locale, id } = await params;
  const profile = await getAvsByIdOrSlug(id);
  if (!profile) return { title: "Profil introuvable | ANEI" };

  const ar = locale === "ar";
  const displayName = ar ? localizeAvsName(profile.displayName, locale) : profile.displayName;
  return {
    title: `${displayName} - ${ar ? profile.specialtyAr : profile.specialtyFr} | ANEI`,
    description: ar
      ? `الملف المهني للمرافق(ة) المدرسي(ة) ${displayName} في ${profile.cityAr} (${profile.governorateAr}). حجز موعد مقابلة مباشرة.`
      : `Profil professionnel de ${profile.displayName}, accompagnant(e) scolaire à ${profile.cityFr} (${profile.governorateFr}). Prenez rendez-vous en ligne.`,
  };
}

export default async function AvsProfileDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ mode?: string; date?: string; slot?: string; book?: string }>;
}) {
  const [{ locale, id }, query] = await Promise.all([params, searchParams]);
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const en = locale === "en";

  const profile = await getAvsByIdOrSlug(id);
  if (!profile) notFound();

  const translated = avsTranslations.find(
    (item) => item.name === profile.displayName || item.slug === profile.slug,
  );

  const city = ar ? profile.cityAr : en ? translated?.city.en ?? profile.cityFr : profile.cityFr;
  const governorate = ar
    ? profile.governorateAr
    : en
      ? translated?.governorate?.en ?? profile.governorateFr
      : profile.governorateFr;
  const specialty = ar ? profile.specialtyAr : en ? translated?.specialty.en ?? profile.specialtyFr : profile.specialtyFr;
  const bio = ar ? profile.bioAr : en ? translated?.bio?.en ?? profile.bioFr : profile.bioFr;
  const schoolsCovered = ar
    ? profile.schoolsCoveredAr
    : en
      ? translated?.schoolsCovered?.en ?? profile.schoolsCoveredFr
      : profile.schoolsCoveredFr;
  const address = ar ? profile.addressAr : profile.addressFr;

  const hourlyRateMillimes = profile.hourlyRateMillimes > 0 ? profile.hourlyRateMillimes : 25000;
  const hourlyRateTnd = Math.round(hourlyRateMillimes / 1000);

  const rawSpecialties = Array.isArray(profile.specialtiesJson) && profile.specialtiesJson.length > 0 ? profile.specialtiesJson : [];
  const baseDomains = profile.interventionDomains ?? translated?.interventionDomains ?? [];
  const domains = [...baseDomains, ...rawSpecialties];

  const rawMethods = Array.isArray(profile.methodsJson) && profile.methodsJson.length > 0 ? profile.methodsJson : [];
  const baseMethods = profile.pedagogicalMethods ?? translated?.pedagogicalMethods ?? [];
  const methods = [...baseMethods, ...rawMethods];

  const displayName = ar ? localizeAvsName(profile.displayName, locale) : profile.displayName;
  const initials = getInitials(displayName, locale, "AV");
  const localizedDomains = [...new Set(domains.map((dom) => localizeDomain(dom, locale)))];
  const localizedMethods = [...new Set(methods.map((method) => localizeMethod(method, locale)))];

  const [certProof, isAvsActive, practitionerStatus, completedTracks, session] = await Promise.all([
    profile.uniqueIdentifier || profile.id
      ? getAvsCertificationProof(profile.uniqueIdentifier || profile.id)
      : Promise.resolve(null),
    profile.userId ? hasActivePersona(profile.userId, "AVS") : Promise.resolve(false),
    profile.userId ? getPractitionerPublicStatus(profile.userId) : Promise.resolve(null),
    profile.userId ? listCompletedTracks(profile.userId) : Promise.resolve([]),
    getSession(),
  ]);

  const { dateIso: tunisToday } = getTunisNowParts();
  const [linkedChildrenRows, freeSlots] = await Promise.all([
    session?.user ? getLinkedStudentsForParent(session.user.id) : [],
    isAvsActive && profile.availabilityStatusLabel !== "UNAVAILABLE"
      ? computeFreeSlots(profile.id, addDaysIso(tunisToday, 1), addDaysIso(tunisToday, 14))
      : [],
  ]);
  const linkedChildren = linkedChildrenRows.map(({ student }) => ({
    id: student.id,
    name: student.name,
  }));

  const isCertified = (certProof?.isCertified ?? false) || (profile.certified && profile.verificationStatus === "CERTIFIED_ACTIVE");
  const education = profile.educationLevel || profile.universityDegree;
  const certStatusText =
    profile.verificationStatus === "SUSPENDED"
      ? ar
        ? "معلّق"
        : "Suspendu"
      : isCertified
        ? ar
          ? "اعتماد ساري"
          : "Certification active"
        : ar
          ? "الاعتماد قيد التحقق"
          : "Certification en cours";

  const nextAvailableSlot = freeSlots[0] ?? null;

  const credentials = [
    ...(education
      ? [
          {
            label: ar ? "المستوى والتأهيل" : en ? "Academic qualification" : "Niveau académique et diplôme",
            value: education,
          },
        ]
      : []),
    {
      label: ar ? "حالة الاعتماد" : en ? "Certification status" : "Statut de certification",
      value: profile.verifiedAt ? `${certStatusText} · ${formatDate(profile.verifiedAt, locale)}` : certStatusText,
    },
  ];

  const experienceLine =
    profile.experienceYears > 0
      ? ar
        ? `${profile.experienceYears} سنوات خبرة ميدانية`
        : en
          ? `${profile.experienceYears} years of experience`
          : `${profile.experienceYears} ans d’expérience`
      : null;

  return (
    <PractitionerProfileView
      locale={locale}
      breadcrumbs={[
        { label: ar ? "الرئيسية" : en ? "Home" : "Accueil", href: `/${locale}` },
        { label: ar ? "دليل المرافقين (AVS)" : en ? "AVS Directory" : "Annuaire AVS", href: `/${locale}/avs` },
        { label: displayName },
      ]}
      header={{
        name: displayName,
        initials,
        image: profile.image,
        disciplineLabel: specialty,
        isCertified,
        certifiedLabel: ar ? "مرافق معتمد ANEI" : en ? "Certified AVS ANEI" : "Certifié ANEI",
        uniqueIdentifier: profile.uniqueIdentifier,
        cityLine: formatCityGovernorate(city, governorate),
        metaLine: experienceLine,
        rating: profile.rating,
        reviewCount: profile.reviewCount,
        practitionerStatus,
        completedTracks,
        contactBandTitle: ar ? "معلومات الاتصال المباشر" : en ? "Direct contact" : "Contact direct",
        contactPhone: profile.showPhonePublicly ? profile.contactPhone || profile.phone : null,
        whatsappPhone: profile.showPhonePublicly ? profile.whatsappPhone : null,
      }}
      sections={{
        about: {
          title: ar ? "نبذة عن المرافق والنهج البيداغوجي" : en ? "About & Approach" : "Présentation & Démarche",
          body: bio,
        },
        whatTheyHelpWith: {
          title: ar ? "مجالات التدخل والاضطرابات المشمولة" : en ? "Needs supported" : "Besoins pris en charge",
          items: localizedDomains,
        },
        methodsAndQualifications: {
          title: ar ? "الأساليب والأدوات والمؤهلات" : en ? "Methods & Qualifications" : "Méthodes & Qualifications",
          credentials,
          tags: localizedMethods,
          certifications: certProof?.certifications?.map((c) => ({
            id: c.id,
            title: ar ? c.courseTitleAr : c.courseTitleFr,
            scorePercent: c.scorePercent,
            hash: c.certificateHash,
          })),
          verifyCertHref:
            certProof?.isCertified || profile.uniqueIdentifier
              ? `/${locale}/certificats/${profile.uniqueIdentifier || profile.id}`
              : null,
          verifyCertLabel: ar ? "عرض الإثبات الرقمي للشهادة الرسمية" : "Vérifier le certificat officiel en ligne",
        },
        whereTheyWork: {
          title: ar ? "المؤسسات التعليمية ونطاق التنقل" : en ? "Schools & Coverage area" : "Lieu d’intervention & Rayon d’action",
          zoneText:
            profile.coveredSchoolsOrZones ||
            schoolsCovered ||
            (ar ? "المؤسسات التعليمية العمومية والخاصة بالمنطقة." : "Établissements primaires et collèges de la zone."),
          address,
          modalitiesText: profile.availableLocationsText,
        },
        pricing: {
          title: ar ? "التسعير وآلية حجز الموعد" : en ? "Rates & Request flow" : "Tarifs & Modalités de demande",
          badgeLabel: ar ? "طلب موعد مباشر" : "Demande de rendez-vous",
          items: [
            {
              label: ar ? "تعريفة الحصة / الساعة التقديرية" : en ? "Indicative session rate" : "Tarif indicatif de la séance",
              priceText: formatAccessiblePrice(hourlyRateMillimes, locale),
              note: ar
                ? "يُرسل طلب الموعد إلى المرافق المدرسي لمتابعته من مساحتك دون خصم إلكتروني."
                : en
                  ? "Appointment requests are sent directly to the AVS practitioner with no online payment required."
                  : "La demande de rendez-vous est transmise directement à l’accompagnant sans prélèvement en ligne.",
            },
          ],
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
        avs: {
          id: profile.id,
          name: displayName,
          specialty,
          city,
          governorate,
          hourlyRateTnd,
          initials,
          domains: localizedDomains,
          phone: profile.showPhonePublicly ? profile.contactPhone || profile.phone : null,
          availability: ar ? profile.availabilityAr : profile.availabilityFr,
          availabilityStatusLabel: isAvsActive ? profile.availabilityStatusLabel : "UNAVAILABLE",
          acceptedModalities: profile.acceptedModalities,
          availableLocationsText: profile.availableLocationsText,
          weeklySchedule: profile.weeklySchedule as Record<string, { enabled: boolean; slots: string[] }>,
        },
      }}
    />
  );
}
