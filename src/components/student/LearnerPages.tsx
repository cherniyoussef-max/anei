import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Check, PlayCircle, type LucideIcon } from "lucide-react";
import { DirectionalIcon } from "@/components/ui/Icon";
import { EmptyState } from "@/components/ui/EmptyState";
import { localizeCourseCategory } from "@/lib/arabic-locale";
import type { Locale } from "@/types";
import { getCourseVisual } from "@/lib/visuals";
import { PageHeader } from "@/components/shell/PageHeader";

export function LearnerPageHeader({
  locale,
  title,
  description,
  action,
  secondaryAction,
  eyebrow,
}: {
  locale?: Locale;
  title: string;
  description: string;
  action?: React.ReactNode;
  secondaryAction?: React.ReactNode;
  eyebrow?: string;
}) {
  return (
    <PageHeader
      locale={locale}
      eyebrow={eyebrow}
      title={title}
      description={description}
      secondaryAction={secondaryAction ?? action}
    />
  );
}

export function LearnerEmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon: LucideIcon;
  title: string;
  body: string;
  action?: { href: string; label: string };
}) {
  return (
    <EmptyState
      icon={icon}
      title={title}
      description={body}
      action={action}
      compact
    />
  );
}

export function LearnerProgress({ value, label }: { value: number; label: string }) {
  const safe = Math.min(100, Math.max(0, value));
  return (
    <div className="learner-progress">
      <progress max={100} value={safe} aria-label={label}>
        {safe}%
      </progress>
      <span dir="ltr" className="tabular-nums">
        {safe}%
      </span>
    </div>
  );
}

export type LearnerCourse = {
  id: string;
  slug: string;
  title: string;
  category: string;
  progress: number;
  status: string;
};

export function LearnerCourseList({
  locale,
  courses,
}: {
  locale: Locale;
  courses: LearnerCourse[];
}) {
  const ar = locale === "ar";
  return (
    <div className="learner-course-grid">
      {courses.map((course) => (
        <article
          className="learner-course-card transition-[border-color,transform] duration-150 ease-out hover:border-[#C9D2DF]"
          key={course.id}
        >
          <Image
            src={getCourseVisual(course.slug)}
            alt=""
            width={360}
            height={220}
            sizes="(max-width: 767px) 100vw, 320px"
          />
          <div className="learner-course-card-body">
            <div className="learner-object-meta">
              <span>{localizeCourseCategory(course.category, locale)}</span>
              {course.progress >= 100 ? (
                <span className="learner-status-success">
                  <Check size={14} strokeWidth={1.75} />
                  {ar ? "مكتملة" : "Terminée"}
                </span>
              ) : null}
            </div>
            <h2>{course.title}</h2>
            <LearnerProgress
              value={course.progress}
              label={
                ar
                  ? `تقدم الدورة ${course.progress}%`
                  : `Progression de la formation : ${course.progress} %`
              }
            />
            <Link
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[8px] bg-[#2559D6] px-4 py-2 text-sm font-semibold text-white transition-[background-color,transform] duration-150 ease-out hover:bg-[#1745B8] active:scale-[0.97] motion-reduce:transition-none sm:w-auto"
              href={`/${locale}/apprendre/${course.slug}`}
            >
              <PlayCircle size={17} strokeWidth={1.75} />
              <span>
                {course.progress >= 100
                  ? ar
                    ? "مراجعة الدورة"
                    : "Revoir la formation"
                  : ar
                    ? "متابعة التعلم"
                    : "Continuer"}
              </span>
              <DirectionalIcon icon={ArrowRight} size={15} />
            </Link>
          </div>
        </article>
      ))}
    </div>
  );
}
