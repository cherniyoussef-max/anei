import Link from "next/link";
import { Star } from "lucide-react";
import "@/components/practitioners/practitioner-profile.css";
import type { Locale } from "@/types";
import { Icon } from "@/components/ui/Icon";
import { PractitionerCredentialsBadges } from "@/components/practitioners/PractitionerCredentialsBadges";
import type { CompletedTrack } from "@/server/tracks/public";
import type { PractitionerPublicStatus } from "@/server/practitioner-applications/public";
import {
  AvsProfileBookingSection,
  type AvsProfileBookingSectionProps,
} from "@/components/interactive/AvsProfileBookingSection";

export type PractitionerProfileViewProps = {
  locale: Locale;
  breadcrumbs: Array<{ label: string; href?: string }>;
  header: {
    name: string;
    initials: string;
    image?: string | null;
    disciplineLabel: string;
    isCertified: boolean;
    certifiedLabel: string;
    uniqueIdentifier?: string | null;
    cityLine: string;
    metaLine?: string | null;
    rating?: number;
    reviewCount?: number;
    practitionerStatus: PractitionerPublicStatus | null;
    completedTracks: CompletedTrack[];
    contactBandTitle?: string;
    contactPhone?: string | null;
    whatsappPhone?: string | null;
  };
  sections: {
    about: {
      title: string;
      body: string;
    };
    whatTheyHelpWith: {
      title: string;
      summary?: string | null;
      items: string[];
    };
    methodsAndQualifications: {
      title: string;
      credentials: Array<{ label: string; value: string; mono?: boolean }>;
      tags: string[];
      certifications?: Array<{
        id: string;
        title: string;
        scorePercent: number;
        hash: string;
      }>;
      verifyCertHref?: string | null;
      verifyCertLabel?: string;
    };
    whereTheyWork: {
      title: string;
      placeName?: string | null;
      address?: string | null;
      zoneText?: string | null;
      modalitiesText?: string | null;
    };
    pricing: {
      title: string;
      badgeLabel?: string | null;
      cancellationNotice?: string | null;
      items: Array<{
        label: string;
        priceText: string;
        note: string;
      }>;
    };
  };
  bookingProps: AvsProfileBookingSectionProps;
};

export function PractitionerProfileView({
  locale,
  breadcrumbs,
  header,
  sections,
  bookingProps,
}: PractitionerProfileViewProps) {
  const ar = locale === "ar";
  const isBookable =
    bookingProps.avs.availabilityStatusLabel !== "UNAVAILABLE" &&
    Array.isArray(bookingProps.freeSlots) &&
    bookingProps.freeSlots.length > 0;

  return (
    <div
      className={`anei-practitioner-page ${isBookable ? "pb-28 lg:pb-16" : "pb-16"}`}
      dir={ar ? "rtl" : "ltr"}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8 space-y-6">
        {/* Breadcrumb */}
        <nav
          aria-label={ar ? "مسار التنقل" : "Fil d’Ariane"}
          className="flex flex-wrap items-center gap-2 text-xs sm:text-sm text-[#556377]"
        >
          {breadcrumbs.map((crumb, index) => (
            <span key={`${crumb.label}-${index}`} className="inline-flex items-center gap-2">
              {index > 0 && <span aria-hidden="true" className="text-[#C8D0DC]">/</span>}
              {crumb.href ? (
                <Link href={crumb.href} className="hover:text-[#082D55] underline underline-offset-4">
                  {crumb.label}
                </Link>
              ) : (
                <span className="font-semibold text-[#0B172A] truncate max-w-[240px] sm:max-w-none">
                  <bdi>{crumb.label}</bdi>
                </span>
              )}
            </span>
          ))}
        </nav>

        {/* Two-column layout: 7 cols profile dossier + 5 cols sticky booking */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start">
          <div className="lg:col-span-7 min-w-0 space-y-5">
            {/* 1. Header Card */}
            <header className="anei-practitioner-card p-6 sm:p-8 space-y-5">
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-5">
                <div className="anei-practitioner-avatar" aria-hidden={!header.image}>
                  {header.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={header.image}
                      alt={header.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span>{header.initials}</span>
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="anei-practitioner-chip anei-practitioner-chip-discipline">
                      {header.disciplineLabel}
                    </span>
                    {header.isCertified && (
                      <span className="anei-practitioner-chip anei-practitioner-chip-certified">
                        <Icon name="check" size={13} />
                        <span>{header.certifiedLabel}</span>
                      </span>
                    )}
                    {header.uniqueIdentifier && (
                      <span className="anei-practitioner-chip anei-practitioner-chip-id font-mono" dir="ltr">
                        <Icon name="shield" size={12} />
                        <span>ID : {header.uniqueIdentifier}</span>
                      </span>
                    )}
                  </div>

                  <h1 className="text-2xl sm:text-3xl font-bold text-[#0B172A] leading-tight">
                    <bdi>{header.name}</bdi>
                  </h1>

                  <PractitionerCredentialsBadges
                    locale={locale}
                    practitionerStatus={header.practitionerStatus}
                    completedTracks={header.completedTracks}
                  />

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs sm:text-sm text-[#34465A] pt-0.5">
                    <span className="inline-flex items-center gap-1.5">
                      <Icon name="map" size={15} className="text-[#C9913F]" aria-hidden="true" />
                      <span>{header.cityLine}</span>
                    </span>
                    {header.metaLine && (
                      <span className="inline-flex items-center gap-1.5">
                        <Icon name="clock" size={15} className="text-[#C9913F]" aria-hidden="true" />
                        <span>{header.metaLine}</span>
                      </span>
                    )}
                    {(header.reviewCount ?? 0) > 0 && (header.rating ?? 0) > 0 && (
                      <span className="inline-flex items-center gap-1 font-semibold">
                        <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-600 shrink-0" aria-hidden="true" />
                        <bdi>{((header.rating ?? 0) / 10).toFixed(1)}</bdi>
                        <span>
                          ({header.reviewCount} {ar ? "تقييم" : "avis"})
                        </span>
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {(header.contactPhone || header.whatsappPhone) && (
                <div className="p-3.5 rounded-[12px] bg-[#FAF7F2] border border-[#E5DFD3] flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs font-bold text-[#34465A]">
                    {header.contactBandTitle || (ar ? "معلومات الاتصال المباشر" : "Contact direct")}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {header.contactPhone && (
                      <a
                        href={`tel:${header.contactPhone}`}
                        className="anei-practitioner-btn-secondary min-h-11 py-2 px-3.5 text-xs"
                      >
                        <Icon name="phone" size={14} />
                        <bdi dir="ltr">{header.contactPhone}</bdi>
                      </a>
                    )}
                    {header.whatsappPhone && (
                      <a
                        href={`https://wa.me/${header.whatsappPhone.replace(/[^0-9]/g, "")}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 min-h-11 py-2 px-3.5 rounded-[12px] bg-[#14765A] text-white text-xs font-bold hover:opacity-95"
                      >
                        <Icon name="messenger" size={14} />
                        <span>WhatsApp</span>
                      </a>
                    )}
                  </div>
                </div>
              )}
            </header>

            {/* 2. About */}
            {sections.about.body.trim() && (
              <section className="anei-practitioner-card p-6 sm:p-8 space-y-3">
                <h2 className="text-lg font-bold text-[#0B172A] border-b border-[#E5DFD3] pb-3">
                  {sections.about.title}
                </h2>
                <p className="text-sm sm:text-[15px] text-[#34465A] leading-relaxed whitespace-pre-line max-w-prose">
                  {sections.about.body}
                </p>
              </section>
            )}

            {/* 3. What they help with */}
            {(sections.whatTheyHelpWith.summary || sections.whatTheyHelpWith.items.length > 0) && (
              <section className="anei-practitioner-card p-6 sm:p-8 space-y-4">
                <h2 className="text-lg font-bold text-[#0B172A] border-b border-[#E5DFD3] pb-3">
                  {sections.whatTheyHelpWith.title}
                </h2>
                {sections.whatTheyHelpWith.summary && (
                  <p className="text-sm text-[#34465A] leading-relaxed">
                    {sections.whatTheyHelpWith.summary}
                  </p>
                )}
                {sections.whatTheyHelpWith.items.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {sections.whatTheyHelpWith.items.map((item) => (
                      <div
                        key={item}
                        className="p-3 rounded-[12px] bg-[#FAF7F2] border border-[#E5DFD3] flex items-center gap-2.5 text-xs sm:text-sm font-semibold text-[#0B172A]"
                      >
                        <Icon name="check" size={14} className="text-[#14765A] shrink-0" />
                        <span>{item}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* 4. Methods & Qualifications */}
            {(sections.methodsAndQualifications.credentials.length > 0 ||
              sections.methodsAndQualifications.tags.length > 0 ||
              (sections.methodsAndQualifications.certifications?.length ?? 0) > 0) && (
              <section className="anei-practitioner-card p-6 sm:p-8 space-y-5">
                <h2 className="text-lg font-bold text-[#0B172A] border-b border-[#E5DFD3] pb-3">
                  {sections.methodsAndQualifications.title}
                </h2>

                {sections.methodsAndQualifications.credentials.length > 0 && (
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs sm:text-sm">
                    {sections.methodsAndQualifications.credentials.map((cred) => (
                      <div key={cred.label} className="p-4 rounded-[12px] bg-[#FAF7F2] border border-[#E5DFD3] space-y-1">
                        <dt className="text-[11px] font-bold text-[#556377]">{cred.label}</dt>
                        <dd className={`font-semibold text-[#0B172A] ${cred.mono ? "font-mono" : ""}`}>{cred.value}</dd>
                      </div>
                    ))}
                  </dl>
                )}

                {sections.methodsAndQualifications.tags.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {sections.methodsAndQualifications.tags.map((tag) => (
                      <span
                        key={tag}
                        className="px-3.5 py-1.5 rounded-full border border-[#E5DFD3] bg-[#FAF7F2] text-[#34465A] text-xs font-semibold"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                )}

                {sections.methodsAndQualifications.certifications &&
                  sections.methodsAndQualifications.certifications.length > 0 && (
                    <div className="space-y-2 pt-1">
                      {sections.methodsAndQualifications.certifications.map((cert) => (
                        <div
                          key={cert.id}
                          className="p-3 rounded-[12px] bg-[#FAF7F2] border border-[#E5DFD3] flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Icon name="award" size={14} className="text-[#C9913F] shrink-0" />
                            <span className="font-semibold text-[#0B172A] truncate">{cert.title}</span>
                          </div>
                          <span className="px-2 py-0.5 rounded-full bg-[#EAF6F1] text-[#0E5C45] font-bold text-[11px]">
                            {cert.scorePercent}%
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                {sections.methodsAndQualifications.verifyCertHref && (
                  <div className="flex justify-end">
                    <Link
                      href={sections.methodsAndQualifications.verifyCertHref}
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-[#082D55] underline underline-offset-4 min-h-11"
                    >
                      <Icon name="check" size={13} />
                      <span>{sections.methodsAndQualifications.verifyCertLabel}</span>
                    </Link>
                  </div>
                )}
              </section>
            )}

            {/* 5. Where they work */}
            <section className="anei-practitioner-card p-6 sm:p-8 space-y-3">
              <h2 className="text-lg font-bold text-[#0B172A] border-b border-[#E5DFD3] pb-3">
                {sections.whereTheyWork.title}
              </h2>
              {sections.whereTheyWork.placeName && (
                <p className="text-sm font-bold text-[#0B172A]">{sections.whereTheyWork.placeName}</p>
              )}
              {sections.whereTheyWork.zoneText && (
                <p className="text-sm text-[#34465A] leading-relaxed">{sections.whereTheyWork.zoneText}</p>
              )}
              {sections.whereTheyWork.address && (
                <p className="text-xs sm:text-sm text-[#556377] flex items-center gap-2">
                  <Icon name="map" size={15} className="text-[#C9913F] shrink-0" aria-hidden="true" />
                  <span>{sections.whereTheyWork.address}</span>
                </p>
              )}
              {sections.whereTheyWork.modalitiesText && (
                <p className="text-xs text-[#556377]">{sections.whereTheyWork.modalitiesText}</p>
              )}
            </section>

            {/* 6. Pricing */}
            <section className="anei-practitioner-card p-6 sm:p-8 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5DFD3] pb-3">
                <h2 className="text-lg font-bold text-[#0B172A]">{sections.pricing.title}</h2>
                {sections.pricing.badgeLabel && (
                  <span className="anei-practitioner-chip anei-practitioner-chip-discipline">
                    {sections.pricing.badgeLabel}
                  </span>
                )}
              </div>

              <div className={`grid grid-cols-1 ${sections.pricing.items.length > 1 ? "sm:grid-cols-2" : ""} gap-4`}>
                {sections.pricing.items.map((item) => (
                  <div
                    key={item.label}
                    className="p-4 rounded-[12px] bg-[#FAF7F2] border border-[#E5DFD3] space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-sm text-[#0B172A]">{item.label}</span>
                      <span className="text-base font-bold text-[#082D55] shrink-0">{item.priceText}</span>
                    </div>
                    <p className="text-xs text-[#34465A] leading-relaxed">{item.note}</p>
                  </div>
                ))}
              </div>

              {sections.pricing.cancellationNotice && (
                <p className="text-xs text-[#34465A] pt-2 border-t border-[#E5DFD3] leading-relaxed">
                  {sections.pricing.cancellationNotice}{" "}
                  <Link
                    href={`/${locale}/conditions#annulation`}
                    className="font-semibold text-[#2559D6] underline underline-offset-2"
                  >
                    {ar ? "سياسة الإلغاء الكاملة" : locale === "en" ? "Full cancellation policy" : "Voir la politique complète"}
                  </Link>
                </p>
              )}
            </section>
          </div>

          {/* Right Column: Sticky Booking Widget */}
          <div className="lg:col-span-5 lg:sticky lg:top-24 min-w-0">
            <AvsProfileBookingSection {...bookingProps} />
          </div>
        </div>
      </div>
    </div>
  );
}
