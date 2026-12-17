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
            <div id="annulation" className="scroll-mt-24 pt-2 border-t border-[var(--border-warm)]">
              <h2 className="text-xl font-bold text-[var(--brand-navy)] mb-3">
                {ar
                  ? "سياسة إلغاء المواعيد والاسترداد المالي"
                  : en
                    ? "Appointment cancellation and refund policy"
                    : "Politique d’annulation des rendez-vous et remboursement"}
              </h2>
              <ul className="space-y-2.5 text-sm sm:text-base text-[var(--text-secondary-warm)] leading-relaxed list-disc ps-5">
                <li>
                  {ar
                    ? "الإلغاء المجاني (استرداد 100٪): قبل 24 ساعة على الأقل من موعد البدء (بتوقيت تونس)، أو إذا كان الموعد لا يزال في انتظار تأكيد المختص."
                    : en
                      ? "Free cancellation (100% refund): at least 24 hours before the scheduled start time (Tunis time), or while the booking is still awaiting practitioner confirmation."
                      : "Annulation gratuite (remboursement 100 %) : au moins 24 heures avant l’heure de début (heure de Tunis), ou tant que le rendez-vous est en attente de confirmation par le praticien."}
                </li>
                <li>
                  {ar
                    ? "الإلغاء المتأخر (< 24 ساعة لموعد مؤكد): يتم استرداد 50٪ من المبلغ للعائلة، والاحتفاظ بـ 50٪ (85٪ للمختص / 15٪ عمولة المنصة)."
                    : en
                      ? "Late cancellation (< 24h on a confirmed booking): 50% refunded to the family, 50% retained (85% practitioner / 15% platform fee)."
                      : "Annulation tardive (< 24h sur un rendez-vous confirmé) : 50 % remboursés à la famille, 50 % conservés (85 % praticien / 15 % commission plateforme)."}
                </li>
                <li>
                  {ar
                    ? "الإلغاء من طرف المختص أو تعذّر التأكيد: استرداد 100٪ تلقائياً للعائلة."
                    : en
                      ? "Practitioner cancellation: 100% automatic refund to the family."
                      : "Annulation par le praticien : remboursement automatique à 100 % à la famille."}
                </li>
                <li>
                  {ar
                    ? "الغياب عن الموعد بعد وقت البدء (No-show): لا يتم استرداد المبلغ ويتم الاحتفاظ بمستحقات المختص والمنصة."
                    : en
                      ? "No-show after start time: 0% refund; full fee is retained."
                      : "Absence au rendez-vous après l’heure de début : aucun remboursement (0 %) ; le montant reste acquis."}
                </li>
                <li>
                  {ar
                    ? "المواعيد المدفوعة عند الجلسة (AVS): يمكن إلغاؤها في أي وقت دون رسوم."
                    : en
                      ? "Pay-on-site AVS requests: may be cancelled anytime at no charge."
                      : "Accompagnements AVS payables sur place : annulables à tout moment sans frais."}
                </li>
              </ul>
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
