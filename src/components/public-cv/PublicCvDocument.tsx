import Link from "next/link";
import { Award, CheckCircle2, ExternalLink, GraduationCap, ShieldCheck } from "lucide-react";
import { formatDate } from "@/lib/i18n";
import type { Locale } from "@/types";
import {
  formatPractitionerLevelBadge,
  type PublicCvProjection,
} from "@/modules/public-cv/domain/projection";

function getInitials(name: string, locale: Locale): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "AN";
  return parts
    .slice(0, 2)
    .map((p) => p.charAt(0).toLocaleUpperCase(locale))
    .join("");
}

export function PublicCvDocument({
  locale,
  cv,
  isPreview = false,
  actionSlot,
}: {
  locale: Locale;
  cv: PublicCvProjection;
  isPreview?: boolean;
  actionSlot?: React.ReactNode;
}) {
  const ar = locale === "ar";
  const headline = ar ? cv.headlineAr || cv.headlineFr : cv.headlineFr || cv.headlineAr;
  const about = ar ? cv.aboutAr || cv.aboutFr : cv.aboutFr || cv.aboutAr;
  const initials = getInitials(cv.displayName, locale);

  return (
    <article
      dir={ar ? "rtl" : "ltr"}
      className="public-cv-card overflow-hidden text-[#2D3A4F]"
      aria-label={ar ? `السيرة العامة لـ ${cv.displayName}` : `CV public de ${cv.displayName}`}
    >
      {/* Top institutional navy accent bar */}
      <div className="h-1.5 w-full bg-[#0C1D39]" aria-hidden="true" />

      {/* Identity & Accreditation Header */}
      <header className="border-b border-[#DFE5EE] bg-white px-6 py-7 sm:px-8 sm:py-8">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-start gap-4 sm:gap-5">
            {cv.photoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={cv.photoUrl}
                alt={cv.displayName}
                className="h-16 w-16 shrink-0 rounded-xl border border-[#DFE5EE] object-cover sm:h-20 sm:w-20"
              />
            ) : (
              <div
                aria-hidden="true"
                className="grid h-16 w-16 shrink-0 place-items-center rounded-xl border border-[#C9D2DF] bg-[#0C1D39] text-lg font-bold text-white sm:h-20 sm:w-20 sm:text-xl"
              >
                {initials}
              </div>
            )}

            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#2559D6]">
                  {ar ? "الملف المهني العام · ANEI" : "Profil professionnel vérifié · ANEI"}
                </span>
                {cv.practitionerBadge ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#14765A]/30 bg-[#EAF6F1] px-3 py-0.5 text-xs font-semibold text-[#14765A]">
                    <ShieldCheck size={14} strokeWidth={2} aria-hidden="true" />
                    <span>{formatPractitionerLevelBadge(cv.practitionerBadge, locale)}</span>
                  </span>
                ) : null}
              </div>

              <h1 className="text-2xl font-bold tracking-tight text-[#0B172A] sm:text-3xl">
                <bdi>{cv.displayName}</bdi>
              </h1>

              {headline ? (
                <p className="max-w-2xl text-base font-medium leading-snug text-[#2D3A4F]">
                  {headline}
                </p>
              ) : null}

              {cv.practitionerBadge?.renewalDueAt ? (
                <p className="text-xs font-medium text-[#68758A]">
                  {cv.practitionerBadge.status === "RENEWAL_DUE"
                    ? ar
                      ? `تجديد الاعتماد مستحق بتاريخ ${formatDate(cv.practitionerBadge.renewalDueAt, locale)}`
                      : `Renouvellement requis avant le ${formatDate(cv.practitionerBadge.renewalDueAt, locale)}`
                    : ar
                      ? `التجديد ساري حتى ${formatDate(cv.practitionerBadge.renewalDueAt, locale)}`
                      : `Renouvellement valide jusqu'au ${formatDate(cv.practitionerBadge.renewalDueAt, locale)}`}
                </p>
              ) : null}
            </div>
          </div>

          {actionSlot ? <div className="shrink-0">{actionSlot}</div> : null}
        </div>
      </header>

      <div className="divide-y divide-[#DFE5EE]">
        {/* About */}
        {about ? (
          <section className="px-6 py-6 sm:px-8" aria-labelledby="cv-about-heading">
            <h2 id="cv-about-heading" className="text-xs font-bold uppercase tracking-wider text-[#68758A]">
              {ar ? "نبذة مهنية" : "Présentation"}
            </h2>
            <p className="mt-3 max-w-[70ch] whitespace-pre-line text-[15px] leading-relaxed text-[#2D3A4F]">
              {about}
            </p>
          </section>
        ) : null}

        {/* Skills */}
        {cv.skills.length > 0 ? (
          <section className="px-6 py-6 sm:px-8" aria-labelledby="cv-skills-heading">
            <h2 id="cv-skills-heading" className="text-xs font-bold uppercase tracking-wider text-[#68758A]">
              {ar ? "المهارات والكفاءات" : "Compétences"}
            </h2>
            <ul className="mt-3 flex flex-wrap gap-2">
              {cv.skills.map((skill) => (
                <li
                  key={skill}
                  className="rounded-lg border border-[#DFE5EE] bg-[#F6F8FB] px-3 py-1.5 text-sm font-medium text-[#0B172A]"
                >
                  {skill}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {/* ANEI Certificates */}
        {cv.showCertificates ? (
          <section className="px-6 py-6 sm:px-8" aria-labelledby="cv-certs-heading">
            <div className="flex items-center justify-between gap-3">
              <h2 id="cv-certs-heading" className="text-xs font-bold uppercase tracking-wider text-[#68758A]">
                {ar ? "شهادات ANEI المعتمدة" : "Certificats ANEI"}
              </h2>
              {cv.certificates.length > 0 ? (
                <span className="text-xs font-semibold text-[#68758A]">
                  {cv.certificates.length}
                </span>
              ) : null}
            </div>

            {cv.certificates.length > 0 ? (
              <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {cv.certificates.map((cert) => {
                  const verifyHref = `/${locale}/verifier/${cert.verificationCode}`;
                  return (
                    <li
                      key={cert.id}
                      className="flex flex-col justify-between gap-3 rounded-xl border border-[#DFE5EE] bg-[#F6F8FB] p-4"
                    >
                      <div className="flex items-start gap-3">
                        <span
                          aria-hidden="true"
                          className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-[#C9D2DF] bg-white text-[#2559D6]"
                        >
                          <Award size={18} strokeWidth={1.75} />
                        </span>
                        <div className="min-w-0">
                          <h3 className="text-sm font-bold leading-snug text-[#0B172A]">
                            {ar ? cert.courseTitleAr : cert.courseTitleFr}
                          </h3>
                          <p className="mt-1 text-xs text-[#68758A]">
                            {ar ? "تاريخ الإصدار: " : "Délivré le "}
                            {formatDate(cert.issuedAt, locale)}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between border-t border-[#DFE5EE] pt-2.5 text-xs">
                        <span className="inline-flex items-center gap-1 font-semibold text-[#14765A]">
                          <CheckCircle2 size={14} aria-hidden="true" />
                          <span>{ar ? "قابل للتحقق" : "Vérifiable en ligne"}</span>
                        </span>
                        {isPreview ? (
                          <span className="font-semibold text-[#2559D6]">
                            {ar ? "رابط التحقق" : "Vérifier"}
                          </span>
                        ) : (
                          <Link
                            href={verifyHref}
                            className="public-cv-no-print inline-flex min-h-[36px] items-center gap-1 font-semibold text-[#2559D6] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6]"
                          >
                            <span>{ar ? "التحقق" : "Vérifier"}</span>
                            <ExternalLink size={12} aria-hidden="true" />
                          </Link>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-[#68758A]">
                {ar ? "لا توجد شهادات محددة للعرض حالياً." : "Aucun certificat sélectionné pour le moment."}
              </p>
            )}
          </section>
        ) : null}

        {/* Completed Tracks */}
        {cv.showTracks && cv.completedTracks.length > 0 ? (
          <section className="px-6 py-6 sm:px-8" aria-labelledby="cv-tracks-heading">
            <h2 id="cv-tracks-heading" className="text-xs font-bold uppercase tracking-wider text-[#68758A]">
              {ar ? "المسارات التكوينية المكتملة" : "Parcours complétés"}
            </h2>
            <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {cv.completedTracks.map((track) => (
                <li
                  key={track.trackId}
                  className="flex items-start gap-3 rounded-xl border border-[#DFE5EE] bg-white p-4"
                >
                  <span
                    aria-hidden="true"
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#F1F4F8] text-[#0C1D39]"
                  >
                    <GraduationCap size={18} strokeWidth={1.75} />
                  </span>
                  <div className="min-w-0">
                    <span className="inline-block rounded-full bg-[#F1F4F8] px-2.5 py-0.5 text-[11px] font-semibold text-[#2D3A4F]">
                      {track.field === "AVS"
                        ? ar ? "مسار مرافق حياة مدرسية" : "Parcours AVS"
                        : ar ? "مسار أخصائي" : "Parcours Spécialiste"}
                    </span>
                    <h3 className="mt-1.5 text-sm font-bold text-[#0B172A]">
                      {ar ? track.titleAr : track.titleFr}
                    </h3>
                    <p className="mt-1 text-xs text-[#68758A]">
                      {ar ? "مكتمل في " : "Complété le "}
                      {formatDate(track.completedAt, locale)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>

      {/* Institutional Verification Footer */}
      <footer className="border-t border-[#DFE5EE] bg-[#F6F8FB] px-6 py-4 text-xs text-[#68758A] sm:px-8">
        <p>
          {ar
            ? "تُصدر الشهادات والمسارات المعروضة في هذه الصفحة حصرياً عبر سجلات الأكاديمية الوطنية للتربية الدامجة (ANEI)."
            : "Les certifications et parcours affichés sur cette page sont issus directement des registres officiels de l’Académie Nationale de l’Éducation Inclusive (ANEI)."}
        </p>
      </footer>
    </article>
  );
}
