import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { PageHero } from "@/components/ui/PageHero";

export default async function TermsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const en = locale === "en";

  const title = ar ? "شروط الاستخدام" : en ? "Terms of use" : "Conditions d’utilisation";
  const lead = ar
    ? "تحدد هذه الصفحة القواعد العامة لاستخدام منصة التكوين."
    : en
      ? "This page sets out the general terms for using the learning platform."
      : "Cette page définit les règles générales d’utilisation de la plateforme de formation.";

  const breadcrumbs = [
    { label: ar ? "الرئيسية" : en ? "Home" : "Accueil", href: `/${locale}` },
    { label: title },
  ];

  return (
    <div className="min-h-screen">
      <PageHero
        breadcrumbLabel={ar ? "مسار التنقل" : en ? "Breadcrumb" : "Fil d’Ariane"}
        breadcrumbs={breadcrumbs}
        eyebrow={ar ? "الإطار القانوني" : en ? "Legal terms" : "Mentions légales"}
        title={title}
        description={lead}
      />
      <section className="py-10 sm:py-14 bg-[var(--surface-page-warm)]">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          <article className="anei-public-card bg-white p-7 sm:p-10 rounded-[20px] border border-[var(--border-warm)] shadow-[var(--shadow-card-soft)] space-y-6">
            <div>
              <h2 className="text-xl font-bold text-[var(--brand-navy)] mb-2">
                {ar ? "الحساب والوصول" : en ? "Account and access" : "Compte et accès"}
              </h2>
              <p className="text-[var(--text-secondary-warm)] leading-relaxed m-0">
                {ar
                  ? "المستخدم مسؤول عن حماية حسابه. الوصول إلى المحتويات المدفوعة أو الخاصة مرتبط بصلاحيات الحساب المسجلة على الخادم."
                  : en
                    ? "You are responsible for protecting your account. Access to paid or private content depends on permissions recorded securely by the platform."
                    : "L’utilisateur protège son compte. L’accès aux contenus payants ou privés dépend des droits enregistrés côté serveur."}
              </p>
            </div>
            <div>
              <h2 className="text-xl font-bold text-[var(--brand-navy)] mb-2">
                {ar ? "المحتوى والشهادات" : en ? "Content and certificates" : "Contenus et certificats"}
              </h2>
              <p className="text-[var(--text-secondary-warm)] leading-relaxed m-0">
                {ar
                  ? "لا يجوز إعادة توزيع الموارد المحمية دون إذن. قواعد منح الشهادات تعتمد على شروط إتمام الدورة المحددة من الأكاديمية."
                  : en
                    ? "Protected resources may not be redistributed without permission. Certificates depend on the course completion rules defined by ANEI."
                    : "Les ressources protégées ne doivent pas être redistribuées sans autorisation. Les certificats dépendent des règles d’achèvement définies par l’Académie."}
              </p>
            </div>
            <p className="text-xs text-[var(--text-muted-warm)] pt-4 border-t border-[var(--border-warm)] m-0">
              {ar
                ? "هذه صيغة تشغيلية أولية وتحتاج إلى مراجعة قانونية قبل الإطلاق التجاري."
                : en
                  ? "This operational draft requires legal review before commercial launch."
                  : "Ce texte est un socle opérationnel et nécessite une validation juridique avant lancement commercial."}
            </p>
          </article>
        </div>
      </section>
    </div>
  );
}
