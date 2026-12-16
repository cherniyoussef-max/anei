import { ShieldCheck } from "lucide-react";
import type { Locale } from "@/types";
import { AccountSecurityPanel } from "@/components/account/AccountSecurityPanel";
import { ProfileForm } from "@/components/account/ProfileForm";
import { PageHeader } from "@/components/shell/PageHeader";

export type ProfessionalProfileFact = {
  label: string;
  value: string | number | null | undefined;
  direction?: "ltr" | "rtl";
};

export function ProfessionalProfilePage({
  locale,
  roleLabel,
  name,
  email,
  phoneNumber,
  phoneVerifiedAt,
  country,
  governorate,
  city,
  professionalTitle,
  professionalFacts,
  hasCredential,
  profilePath,
  children,
}: {
  locale: Locale;
  roleLabel: string;
  name: string;
  email: string;
  phoneNumber?: string | null;
  phoneVerifiedAt?: Date | null;
  country?: string | null;
  governorate?: string | null;
  city?: string | null;
  professionalTitle: string;
  professionalFacts: ProfessionalProfileFact[];
  hasCredential: boolean;
  profilePath?: string;
  children?: React.ReactNode;
}) {
  const ar = locale === "ar";
  const facts = professionalFacts.filter((fact) => fact.value !== null && fact.value !== undefined && fact.value !== "");
  const location = [city, governorate, country].filter(Boolean).join(ar ? "، " : ", ");

  return <div className="professional-profile-page">
    <PageHeader
      locale={locale}
      eyebrow={roleLabel}
      title={ar ? "الملف الشخصي وإعدادات الأمان" : "Profil & Paramètres de Sécurité"}
      description={ar ? "حدّث اسمك المعروض وراجع بياناتك المهنية وإعدادات حماية حسابك." : "Gérez votre identité, vos informations de contact et la sécurité de votre compte."}
      badge={
        <span className="professional-profile-status">
          <ShieldCheck size={16} strokeWidth={1.75} aria-hidden="true" />
          {ar ? "ملف نشط" : "Profil actif"}
        </span>
      }
    />

    <section className="professional-identity" aria-labelledby="professional-identity-title">
      <span className="professional-avatar" aria-hidden="true">{name.trim().charAt(0).toLocaleUpperCase(locale)}</span>
      <div>
        <h2 id="professional-identity-title">{name}</h2>
        <p dir="ltr">{email}</p>
      </div>
      <dl>
        <div><dt>{ar ? "الهاتف" : "Téléphone"}</dt><dd dir="ltr">{phoneNumber || (ar ? "غير مسجل" : "Non renseigné")}</dd></div>
        <div><dt>{ar ? "الموقع" : "Localisation"}</dt><dd>{location || (ar ? "غير مسجل" : "Non renseignée")}</dd></div>
        <div><dt>{ar ? "التحقق" : "Vérification"}</dt><dd>{phoneVerifiedAt ? (ar ? "الهاتف موثّق" : "Téléphone vérifié") : (ar ? "البريد موثّق" : "Email vérifié")}</dd></div>
      </dl>
    </section>

    <section className="professional-details" aria-labelledby="professional-name-title">
      <div className="professional-section-heading">
        <h2 id="professional-name-title">{ar ? "الاسم المعروض" : "Identité affichée"}</h2>
        <p>{ar ? "يظهر هذا الاسم في مساحتك المهنية والرسائل والشهادات." : "Ce nom est affiché dans votre espace, vos échanges et vos documents officiels."}</p>
      </div>
      <ProfileForm locale={locale} name={name} />
    </section>

    {facts.length > 0 ? (
      <section className="professional-details" aria-labelledby="professional-details-title">
        <div className="professional-section-heading">
          <h2 id="professional-details-title">{professionalTitle}</h2>
          <p>{ar ? "المعلومات المعتمدة المرتبطة بهذا الدور." : "Informations enregistrées pour votre rôle professionnel."}</p>
        </div>
        <dl className="professional-fact-list">
          {facts.map((fact) => (
            <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd dir={fact.direction}>{fact.value}</dd>
            </div>
          ))}
        </dl>
      </section>
    ) : null}

    {children}

    <AccountSecurityPanel
      locale={locale}
      name={name}
      email={email}
      phoneNumber={phoneNumber}
      phoneVerifiedAt={phoneVerifiedAt}
      hasCredential={hasCredential}
      showIdentityAndContact={false}
      profilePath={profilePath}
    />
  </div>;
}
