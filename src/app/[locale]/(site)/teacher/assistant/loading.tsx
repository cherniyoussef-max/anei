import { SpaceListSkeleton } from "@/components/spaces/SpaceListSkeleton";

export default function TeacherAssistantLoading() {
  return <SpaceListSkeleton rows={3} withFilterBar={false} columns={1} />;
}
