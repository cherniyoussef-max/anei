import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { env } from "@/server/env";
import { PageHero } from "@/components/ui/PageHero";

export default async function PrivacyPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";
  const en = locale === "en";

  const title = ar ? "سياسة الخصوصية" : en ? "Privacy policy" : "Politique de confidentialité";
  const lead = ar
    ? "توضح هذه الصفحة مبادئ المنصة بشأن جمع البيانات واستخدامها وحمايتها."
    : en
      ? "This page explains how the platform collects, uses and protects personal data."
      : "Cette page présente les principes de la plateforme concernant la collecte, l’utilisation et la protection des données.";

  const breadcrumbs = [
    { label: ar ? "الرئيسية" : en ? "Home" : "Accueil", href: `/${locale}` },
    { label: title },
  ];

  return (
    <div className="min-h-screen">
      <PageHero
        breadcrumbLabel={ar ? "مسار التنقل" : en ? "Breadcrumb" : "Fil d’Ariane"}
        breadcrumbs={breadcrumbs}
        eyebrow={ar ? "البيانات الشخصية" : en ? "Personal data" : "Données personnelles"}
        title={title}
        description={lead}
      />
      <section className="py-10 sm:py-14 bg-[var(--surface-page-warm)]">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          <article className="anei-public-card bg-white p-7 sm:p-10 rounded-[20px] border border-[var(--border-warm)] shadow-[var(--shadow-card-soft)] space-y-6">
            <div>
              <h2 className="text-xl font-bold text-[var(--brand-navy)] mb-2">
                {ar ? "البيانات المستخدمة" : en ? "Data we use" : "Données utilisées"}
              </h2>
              <p className="text-[var(--text-secondary-warm)] leading-relaxed m-0">
                {ar
                  ? "تُستخدم بيانات الحساب والتسجيل والمشتريات والتقدم لتقديم الخدمة وتأمين الوصول. لا ينبغي جمع بيانات غير ضرورية."
                  : en
                    ? "Account, registration, purchase and learning-progress data is used to provide the service and secure access. Unnecessary data should not be collected."
                    : "Les données de compte, d’inscription, d’achat et de progression sont utilisées pour fournir le service et sécuriser les accès. Les données inutiles ne doivent pas être collectées."}
              </p>
            </div>
            <div>
              <h2 className="text-xl font-bold text-[var(--brand-navy)] mb-2">
                {ar ? "الأمان والاحتفاظ" : en ? "Security and retention" : "Sécurité et conservation"}
              </h2>
              <p className="text-[var(--text-secondary-warm)] leading-relaxed m-0">
                {ar
                  ? "تطبق المنصة ضوابط وصول وتسجيلًا أمنيًا ونسخًا احتياطية. يجب اعتماد مدد الاحتفاظ النهائية بعد المراجعة القانونية قبل الإطلاق."
                  : en
                    ? "The platform uses access controls, security logging and backups. Final retention periods must be approved through legal review before launch."
                    : "La plateforme applique des contrôles d’accès, une journalisation de sécurité et des sauvegardes. Les durées définitives de conservation doivent être validées juridiquement avant lancement."}
              </p>
            </div>
            <div>
              <h2 className="text-xl font-bold text-[var(--brand-navy)] mb-2">
                {ar ? "التواصل" : en ? "Contact" : "Contact"}
              </h2>
              <p className="text-[var(--text-secondary-warm)] leading-relaxed m-0" dir="ltr">
                {env.CONTACT_EMAIL}
              </p>
            </div>
            <p className="text-xs text-[var(--text-muted-warm)] pt-4 border-t border-[var(--border-warm)] m-0">
              {ar
                ? "يجب مراجعة هذه السياسة من قبل المستشار القانوني للأكاديمية قبل الإنتاج."
                : en
                  ? "ANEI’s legal counsel must review this policy before production launch."
                  : "Cette politique doit être revue par le conseil juridique de l’Académie avant mise en production."}
            </p>
          </article>
        </div>
      </section>
    </div>
  );
}
