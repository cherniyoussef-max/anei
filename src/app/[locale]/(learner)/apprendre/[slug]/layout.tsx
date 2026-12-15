import type { ReactNode } from "react";
import { CourseFullscreenHost } from "@/components/learning/CourseFullscreenHost";

export default async function CourseLearningLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return <CourseFullscreenHost slug={slug}>{children}</CourseFullscreenHost>;
}
