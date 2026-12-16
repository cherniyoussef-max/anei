import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { AlertTriangle, CheckCircle2, HelpCircle, ShieldAlert } from "lucide-react";
import { formatDate, isLocale } from "@/lib/i18n";
import { verifyCertificateByCodeConstantTime } from "@/server/public-cv/service";
import { consumeRateLimit, headersFingerprint } from "@/server/security/rate-limit";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const ar = locale === "ar";
  return {
    title: ar ? "التحقق من شهادة ANEI | ANEI" : "Vérification de certificat | ANEI",
    description: ar
      ? "التحقق الرسمي والفوري من صحة الشهادات الصادرة عن الأكاديمية الوطنية للتربية الدامجة."
      : "Vérification officielle en ligne d'un certificat délivré par l'Académie Nationale de l'Éducation Inclusive.",
    robots: { index: false, follow: false },
  };
}

export default async function VerifyCertificatePage({
  params,
}: {
  params: Promise<{ locale: string; code: string }>;
}) {
  const { locale, code } = await params;
  if (!isLocale(locale)) notFound();
  const ar = locale === "ar";

  const reqHeaders = await headers();
  const ipKey = headersFingerprint(reqHeaders);
  const rate = await consumeRateLimit(`cert-verify-page:${ipKey}`, 40, 60);

  if (!rate.allowed) {
    return (
      <section className="bg-[#F6F8FB] py-12 px-4 sm:py-16" dir={ar ? "rtl" : "ltr"}>
        <div className="mx-auto max-w-xl rounded-2xl border border-[#DFE5EE] bg-white p-6 sm:p-8">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-amber-50 text-[#B45309]">
              <AlertTriangle size={20} strokeWidth={2} aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-lg font-bold text-[#0B172A]">
                {ar ? "تم تجاوز حد طلبات التحقق مؤقتاً" : "Trop de tentatives de vérification"}
              </h1>
              <p className="mt-1.5 text-sm leading-relaxed text-[#68758A]">
                {ar
                  ? `يرجى الانتظار ${rate.retryAfterSeconds} ثانية ثم إعادة المحاولة.`
                  : `Veuillez patienter ${rate.retryAfterSeconds} secondes avant de réessayer.`}
              </p>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const verification = await verifyCertificateByCodeConstantTime(code);

  return (
    <section className="bg-[#F6F8FB] py-12 px-4 sm:py-16" dir={ar ? "rtl" : "ltr"}>
      <div className="mx-auto max-w-xl">
        <div className="overflow-hidden rounded-2xl border border-[#DFE5EE] bg-white">
          <div className="h-1.5 w-full bg-[#0C1D39]" aria-hidden="true" />

          <div className="p-6 sm:p-8 space-y-6">
            <header className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-[#2559D6]">
                {ar ? "التحقق الرسمي من الشهادات · ANEI" : "Registre officiel de vérification · ANEI"}
              </p>
              <h1 className="text-2xl font-bold tracking-tight text-[#0B172A]">
                {ar ? "حالة الشهادة" : "Authenticité du certificat"}
              </h1>
            </header>

            {verification.status === "valid" ? (
              <>
                <div
                  role="status"
                  className="flex items-start gap-3 rounded-xl border border-[#14765A]/30 bg-[#EAF6F1] p-4 text-[#14765A]"
                >
                  <CheckCircle2 size={22} strokeWidth={2} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-bold">
                      {ar ? "شهادة صالحة وموثقة" : "Certificat valide"}
                    </p>
                    <p className="mt-0.5 text-xs text-[#14765A]/90">
                      {ar
                        ? "هذه الشهادة مسجلة وسارية في السجل الرسمي للأكاديمية."
                        : "Ce certificat est enregistré et actif dans le registre officiel de l'Académie."}
                    </p>
                  </div>
                </div>

                <dl className="divide-y divide-[#DFE5EE] rounded-xl border border-[#DFE5EE] bg-[#F6F8FB]">
                  <div className="px-4 py-3.5 sm:grid sm:grid-cols-3 sm:gap-4">
                    <dt className="text-xs font-semibold text-[#68758A]">
                      {ar ? "اسم صاحب الشهادة" : "Titulaire"}
                    </dt>
                    <dd className="mt-1 text-sm font-bold text-[#0B172A] sm:col-span-2 sm:mt-0">
                      <bdi>{verification.holderName}</bdi>
                    </dd>
                  </div>
                  <div className="px-4 py-3.5 sm:grid sm:grid-cols-3 sm:gap-4">
                    <dt className="text-xs font-semibold text-[#68758A]">
                      {ar ? "الدورة التكوينية" : "Formation"}
                    </dt>
                    <dd className="mt-1 text-sm font-semibold text-[#0B172A] sm:col-span-2 sm:mt-0">
                      {ar ? verification.courseTitleAr : verification.courseTitleFr}
                    </dd>
                  </div>
                  <div className="px-4 py-3.5 sm:grid sm:grid-cols-3 sm:gap-4">
                    <dt className="text-xs font-semibold text-[#68758A]">
                      {ar ? "تاريخ الإصدار" : "Date de délivrance"}
                    </dt>
                    <dd className="mt-1 text-sm font-medium text-[#2D3A4F] sm:col-span-2 sm:mt-0">
                      {formatDate(verification.issuedAt, locale)}
                    </dd>
                  </div>
                </dl>
              </>
            ) : verification.status === "revoked" ? (
              <>
                <div
                  role="status"
                  className="flex items-start gap-3 rounded-xl border border-[#B91C1C]/30 bg-red-50 p-4 text-[#B91C1C]"
                >
                  <ShieldAlert size={22} strokeWidth={2} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-bold">
                      {ar ? "شهادة ملغاة" : "Certificat révoqué"}
                    </p>
                    <p className="mt-0.5 text-xs text-[#B91C1C]/90">
                      {ar
                        ? "تم إلغاء هذه الشهادة ولم تعد صالحة."
                        : "Ce certificat a été révoqué par l'Académie et n'est plus valide."}
                    </p>
                  </div>
                </div>

                <dl className="divide-y divide-[#DFE5EE] rounded-xl border border-[#DFE5EE] bg-[#F6F8FB]">
                  <div className="px-4 py-3.5 sm:grid sm:grid-cols-3 sm:gap-4">
                    <dt className="text-xs font-semibold text-[#68758A]">
                      {ar ? "اسم صاحب الشهادة" : "Titulaire"}
                    </dt>
                    <dd className="mt-1 text-sm font-bold text-[#0B172A] sm:col-span-2 sm:mt-0">
                      <bdi>{verification.holderName}</bdi>
                    </dd>
                  </div>
                  <div className="px-4 py-3.5 sm:grid sm:grid-cols-3 sm:gap-4">
                    <dt className="text-xs font-semibold text-[#68758A]">
                      {ar ? "الدورة التكوينية" : "Formation"}
                    </dt>
                    <dd className="mt-1 text-sm font-semibold text-[#0B172A] sm:col-span-2 sm:mt-0">
                      {ar ? verification.courseTitleAr : verification.courseTitleFr}
                    </dd>
                  </div>
                  <div className="px-4 py-3.5 sm:grid sm:grid-cols-3 sm:gap-4">
                    <dt className="text-xs font-semibold text-[#68758A]">
                      {ar ? "تاريخ الإصدار" : "Date de délivrance"}
                    </dt>
                    <dd className="mt-1 text-sm font-medium text-[#2D3A4F] sm:col-span-2 sm:mt-0">
                      {formatDate(verification.issuedAt, locale)}
                    </dd>
                  </div>
                </dl>
              </>
            ) : (
              <div
                role="status"
                className="flex items-start gap-3 rounded-xl border border-[#C9D2DF] bg-[#F1F4F8] p-4 text-[#2D3A4F]"
              >
                <HelpCircle size={22} strokeWidth={2} className="mt-0.5 shrink-0 text-[#68758A]" aria-hidden="true" />
                <div>
                  <p className="text-sm font-bold text-[#0B172A]">
                    {ar ? "رمز غير معروف" : "Certificat inconnu"}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-[#68758A]">
                    {ar
                      ? "لا توجد شهادة مطابقة لرمز التحقق هذا في سجلات ANEI."
                      : "Aucun certificat ne correspond à ce code de vérification dans les registres ANEI."}
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
