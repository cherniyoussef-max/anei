import Image from "next/image";
import { Building2, Phone } from "lucide-react";
import type { Locale } from "@/types";
import type { InitialAccountUser } from "@/components/auth/AccountActions";
import { INSTITUTION } from "@/lib/config/institution";
import { NavLink as Link } from "@/components/shell/NavLink";
import { SiteHeaderControls } from "./SiteHeaderControls";

export function SiteHeader({ locale, initialUser }: {
  locale: Locale;
  initialUser?: InitialAccountUser;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  const brand = (
    <Link
      href={`/${locale}`}
      className="site-brand-link order-1 inline-flex items-center gap-1.5 sm:gap-2 lg:gap-3 shrink-0 hover:opacity-95 motion-safe:transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary)] rounded-[8px]"
      aria-label={
        ar
          ? "الأكاديمية الوطنية للتربية الدامجة - الرئيسية"
          : en
            ? "National Academy of Inclusive Education - Home"
            : "Académie Nationale de l’Éducation Inclusive - Accueil"
      }
    >
      <Image
        src="/brand/anei-mark-trimmed-2x.webp"
        alt="ANEI"
        width={304}
        height={160}
        preload
        sizes="(min-width: 1024px) 72px, (min-width: 640px) 61px, 50px"
        className="h-[24px] min-[360px]:h-[26px] sm:h-[32px] lg:h-[38px] w-auto object-contain shrink-0"
      />
      <span
        className="hidden min-[350px]:block w-px h-5 sm:h-6 lg:h-7 bg-[#DFE5EE] shrink-0"
        aria-hidden="true"
      />
      <span className="min-[350px]:hidden text-[13px] font-bold tracking-tight text-[#0B172A]">
        ANEI
      </span>
      <span className="hidden min-[350px]:flex flex-col justify-center leading-tight min-w-0">
        <span className="text-[11.5px] sm:text-[13px] lg:text-[14px] font-bold tracking-tight text-[#0B172A] whitespace-nowrap">
          {ar ? "الأكاديمية الوطنية" : en ? "National Academy" : "Académie Nationale"}
        </span>
        <span className="text-[9.5px] sm:text-[10.5px] lg:text-[11.5px] font-medium text-[#4A5468] whitespace-nowrap mt-0.5">
          {ar
            ? "للتربية الدامجة"
            : en
              ? "of Inclusive Education"
              : "de l’Éducation Inclusive"}
        </span>
      </span>
    </Link>
  );
  const utilities = (
    <div className="flex items-center gap-4 xl:gap-5 shrink-0 text-[13px] font-medium text-[#2D3A4F]">
      <Link
        href={`/${locale}/contact?type=school`}
        className="inline-flex items-center gap-1.5 min-h-[40px] hover:text-[#0B172A] whitespace-nowrap rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary)]"
      >
        <Building2 size={15} className="text-[#A66F24] shrink-0" aria-hidden="true" />
        <span>{ar ? "المؤسسات" : en ? "Schools" : "Établissements"}</span>
      </Link>
      <a
        href={`tel:${INSTITUTION.phones.national.replaceAll(" ", "")}`}
        className="inline-flex items-center gap-1.5 min-h-[40px] hover:text-[#0B172A] whitespace-nowrap rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary)]"
      >
        <Phone size={15} className="text-[#A66F24] shrink-0" aria-hidden="true" />
        <bdi dir="ltr">{INSTITUTION.phones.national}</bdi>
      </a>
    </div>
  );

  return <SiteHeaderControls locale={locale} initialUser={initialUser} brand={brand} utilities={utilities} />;
}
