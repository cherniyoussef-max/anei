import { PersonaDashboardSkeleton } from "@/modules/personas/components/PersonaPages";

export default function OrganizationLoading() {
  return <PersonaDashboardSkeleton metricsCount={2} splitColumns={false} />;
}
