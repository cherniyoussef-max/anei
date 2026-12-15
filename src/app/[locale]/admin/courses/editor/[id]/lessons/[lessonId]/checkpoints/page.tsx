import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { isLocale } from "@/lib/i18n";
import { requireAdminPermission } from "@/server/auth/session";

export const dynamic = "force-dynamic";

export default async function AdminLessonCheckpointsRedirectPage({
  params,
}: {
  params: Promise<{ locale: string; id: string; lessonId: string }>;
}) {
  const { locale, id, lessonId } = await params;
  if (
    !isLocale(locale) ||
    !z.string().uuid().safeParse(id).success ||
    !z.string().uuid().safeParse(lessonId).success
  ) {
    notFound();
  }
  await requireAdminPermission(locale, "courses.update");
  redirect(`/${locale}/admin/courses/editor/${id}/lessons/${lessonId}#checkpoints`);
}
