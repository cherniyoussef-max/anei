import { SpaceListSkeleton } from "@/components/spaces/SpaceListSkeleton";

export default function SpecialistInterventionsLoading() {
  return <SpaceListSkeleton rows={4} withFilterBar columns={2} />;
}
