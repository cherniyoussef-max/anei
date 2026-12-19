import type { Metadata } from "next";
import { headers } from "next/headers";
import { Plus_Jakarta_Sans, IBM_Plex_Sans_Arabic } from "next/font/google";
import "./globals.css";

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-sans",
  weight: "variable",
  display: "swap",
  adjustFontFallback: true,
  fallback: ["system-ui", "-apple-system", "Segoe UI", "Arial", "sans-serif"],
});
const ibmPlexSansArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic"],
  preload: false,
  variable: "--font-arabic",
  weight: ["400", "500", "600", "700"],
  display: "swap",
  adjustFontFallback: true,
  fallback: ["Tahoma", "Arial", "sans-serif"],
});

function getMetadataBase(): URL {
  const raw = process.env.APP_URL;
  if (raw && !raw.includes("[SENSITIVE]")) {
    try {
      return new URL(raw);
    } catch {
      // fallback to canonical production URL
    }
  }
  return new URL("https://anei-six.vercel.app");
}

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: {
    default: "ANEI - Académie Nationale de l’Éducation Inclusive",
    template: "%s | ANEI",
  },
  description: "Plateforme bilingue de formation continue dédiée à l’éducation inclusive.",
  metadataBase: getMetadataBase(),
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/brand/icon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon.ico", sizes: "any" },
    ],
    apple: [
      { url: "/brand/icon-180.png", sizes: "180x180", type: "image/png" },
    ],
  },
  openGraph: {
    title: "ANEI - Académie Nationale de l’Éducation Inclusive",
    description: "Plateforme bilingue de formation continue dédiée à l’éducation inclusive.",
    type: "website",
    siteName: "ANEI",
    images: [
      {
        url: "/brand/anei-og-1200x630.png",
        width: 1200,
        height: 630,
        alt: "Académie Nationale de l’Éducation Inclusive",
      },
    ],
  },
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // The proxy derives the locale from the URL so the actual document language is
  // correct for assistive technology; a nested div with lang/dir is not enough.
  const requestHeaders = await headers();
  const requestedLocale = requestHeaders.get("x-anei-locale");
  const locale = requestedLocale === "ar" ? "ar" : requestedLocale === "en" ? "en" : "fr";

  return (
    <html
      lang={locale}
      dir={locale === "ar" ? "rtl" : "ltr"}
      className={`${plusJakartaSans.variable} ${ibmPlexSansArabic.variable}`}
      data-scroll-behavior="smooth"
    >
      <body>
        <a className="skip-link" href="#main-content">
          {locale === "ar" ? "الانتقال إلى المحتوى" : locale === "en" ? "Skip to content" : "Aller au contenu"}
        </a>
        {children}
      </body>
    </html>
  );
}
