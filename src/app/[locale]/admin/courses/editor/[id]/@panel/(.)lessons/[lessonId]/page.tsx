import LessonPage from "../../../lessons/[lessonId]/page";
import { AdminLessonPanel } from "@/components/admin/AdminLessonPanel";

export default async function LessonPanelPage({ params }: Parameters<typeof LessonPage>[0]) {
  const { locale } = await params;
  return <AdminLessonPanel ar={locale === "ar"}><LessonPage params={params} /></AdminLessonPanel>;
}
