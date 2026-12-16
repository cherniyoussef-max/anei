import { SpaceListSkeleton } from "@/components/spaces/SpaceListSkeleton";

export default function TeacherCohortsLoading() {
  return <SpaceListSkeleton rows={4} withFilterBar={false} columns={2} />;
}
