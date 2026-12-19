import type { Locale } from "@/types";

export function isNavItemActive(pathname: string, href: string, base: string, matchExact = false) {
  // An action or filtered view is not the current section.
  if (href.includes("#") || href.includes("?")) return false;
  if (pathname === href) return true;
  return !matchExact && href.startsWith(`${base}/`) && pathname.startsWith(`${href}/`);
}

export function languageHref(pathname: string, search: string, locale: Locale) {
  const path = pathname.replace(/^\/(fr|ar|en)(?=\/|$)/, `/${locale}`);
  return search ? `${path}?${search}` : path;
}
