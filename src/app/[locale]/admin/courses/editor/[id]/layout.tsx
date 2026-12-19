import type { ReactNode } from "react";

export default function StudioLayout({ children, panel }: { children: ReactNode; panel: ReactNode }) {
  return <>{children}{panel}</>;
}
