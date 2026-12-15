import { PersonaDashboardSkeleton } from "@/modules/personas/components/PersonaPages";

export default function ParentLoading() {
  return <PersonaDashboardSkeleton metricsCount={4} splitColumns />;
}
