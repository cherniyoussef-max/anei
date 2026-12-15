// Keep route transitions immediate without flashing opacity:0 or shifting layout.
// RouteProgressBar in [locale]/layout.tsx provides subtle navigation feedback.
export default function LocaleTemplate({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
