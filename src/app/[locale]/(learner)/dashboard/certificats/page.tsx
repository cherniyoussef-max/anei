import { notFound } from "next/navigation";
import Link from "next/link";
import { Award, Download } from "lucide-react";
import { formatDate, isLocale } from "@/lib/i18n";
import { requireLearnerSpaceAccess } from "@/server/auth/session";
import { getLearnerCertificatesPage } from "@/server/queries/account";
import { PageHeader } from "@/components/shell/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";

export const dynamic = "force-dynamic";

export default async function LearnerCertificatesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireLearnerSpaceAccess(locale, { targetPath: `/${locale}/dashboard/certificats` });
  const ar = locale === "ar";
  const rows = await getLearnerCertificatesPage(session.user.id);

  return (
    <div className="learner-page space-y-5">
      <PageHeader
        locale={locale}
        title={ar ? "شهاداتي" : "Mes certificats"}
        description={
          ar
            ? "راجع إنجازاتك وافتح شهاداتك القابلة للتحقق."
            : "Retrouvez vos réussites et ouvrez vos certificats vérifiables."
        }
      />
      {rows.length ? (
        <div className="learner-certificate-grid">
          {rows.map(({ certificate, course }) => (
            <article key={certificate.id}>
              <span className="learner-certificate-mark" aria-hidden="true">
                <Award size={27} strokeWidth={1.75} />
              </span>
              <div>
                <small>{ar ? "شهادة إتمام" : "Certificat de réussite"}</small>
                <h2>{ar ? course.titleAr : course.titleFr}</h2>
                <dl>
                  <div>
                    <dt>{ar ? "تاريخ الإصدار" : "Délivré le"}</dt>
                    <dd>{formatDate(certificate.issuedAt, locale)}</dd>
                  </div>
                  <div>
                    <dt>{ar ? "المعرّف" : "Identifiant"}</dt>
                    <dd dir="ltr" className="tabular-nums">
                      {certificate.code}
                    </dd>
                  </div>
                </dl>
              </div>
              <div className="learner-card-actions">
                <Link className="student-primary-action min-h-[44px]" href={`/${locale}/certificats/${certificate.code}`}>
                  {ar ? "عرض" : "Voir"}
                </Link>
                <Link
                  className="student-secondary-action min-h-[44px]"
                  href={`/${locale}/verifier/${certificate.verificationCode}`}
                >
                  {ar ? "تحقق" : "Vérifier"}
                </Link>
                <a
                  className="student-secondary-action min-h-[44px]"
                  href={`/api/account/certificates/${certificate.id}/download`}
                >
                  <Download size={16} strokeWidth={1.75} />
                  {ar ? "تحميل" : "Télécharger"}
                </a>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState
          locale={locale}
          icon={Award}
          title={
            ar
              ? "أكمل أول دورة للحصول على شهادة"
              : "Terminez votre première formation pour obtenir un certificat"
          }
          description={
            ar
              ? "تصدر الشهادات تلقائيًا بعد استيفاء شروط الدورة."
              : "Les certificats sont délivrés par le système lorsque les conditions de la formation sont remplies."
          }
          action={{ href: `/${locale}/dashboard/formations`, label: ar ? "عرض دوراتي" : "Voir mes formations" }}
        />
      )}
    </div>
  );
}
