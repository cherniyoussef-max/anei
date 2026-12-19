import { cache } from "react";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { formatDate, formatMillimes, isLocale } from "@/lib/i18n";
import { Icon } from "@/components/ui/Icon";
import { getCourseVisual } from "@/lib/visuals";
import { CheckoutButton } from "@/components/commerce/CheckoutButton";
import { getPublishedCourse } from "@/server/queries/catalog";
import { YoutubeLessonPlayer } from "@/components/learning/YoutubeLessonPlayer";
import { getPaymentCapabilities } from "@/server/payments";
import { getSession } from "@/server/auth/session";
import { db } from "@/server/db";
import { enrollments } from "@/server/db/schema";
import { courses as courseTranslations } from "@/lib/data";
import { publicDataOr } from "@/server/queries/public-fallback";
import {
  localizeCourseCategory,
  localizeCourseLevel,
  localizeCourseMode,
  localizeTrainerName,
} from "@/lib/arabic-locale";

import type { Metadata } from "next";

export const dynamic = "force-dynamic";

// Deduplicate metadata and page reads only within this request (preview URLs can expire).
const publishedCourse = cache(getPublishedCourse);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale, slug } = await params;
  const result = await publicDataOr("course-meta", () => publishedCourse(slug), null);
  if (!result) return { title: "Formation | ANEI" };
  const ar = locale === "ar";
  const title = ar ? `${result.course.titleAr} | ANEI` : `${result.course.titleFr} | ANEI`;
  const description = ar ? result.course.descriptionAr : result.course.descriptionFr;
  return {
    title,
    description,
    alternates: {
      canonical: `/${locale}/formations/${slug}`,
      languages: {
        fr: `/fr/formations/${slug}`,
        ar: `/ar/formations/${slug}`,
      },
    },
    openGraph: {
      title,
      description,
      type: "article",
    },
  };
}

export default async function CourseDetailPage({ params }: { params: Promise<{ locale: string; slug: string }> }) {
  const { locale, slug } = await params;
  if (!isLocale(locale)) notFound();
  const [result, session] = await Promise.all([
    publicDataOr("course-detail", () => publishedCourse(slug), null),
    publicDataOr("course-session", getSession, null),
  ]);
  if (!result) notFound();
  const { course, lessons, modules } = result;
  const ar = locale === "ar";
  const en = locale === "en";
  const translated = courseTranslations.find((item) => item.slug === course.slug);
  const title = ar ? course.titleAr : en ? translated?.title.en ?? course.titleFr : course.titleFr;
  const description = ar ? course.descriptionAr : en ? translated?.description.en ?? course.descriptionFr : course.descriptionFr;
  const summary = ar ? course.summaryAr : en ? translated?.description.en ?? course.summaryFr : course.summaryFr;
  const objectives = ar ? course.objectives.ar : en ? translated?.objectives.en ?? course.objectives.fr : course.objectives.fr;
  let enrolled = false;
  if (session) {
    const [row] = await publicDataOr("course-enrollment", () => db.select({ id: enrollments.id }).from(enrollments).where(and(eq(enrollments.userId, session.user.id), eq(enrollments.courseId, course.id))).limit(1), []);
    enrolled = Boolean(row);
  }
  const preview = lessons.find((lesson) => lesson.preview && (lesson.videoUrl || (lesson.mediaProvider === "youtube" && lesson.mediaRef)));
  const moduleGroups = modules.map((courseModule) => ({ module: courseModule, lessons: lessons.filter((lesson) => lesson.moduleId === courseModule.id) })).filter((group) => group.lessons.length);
  const ungrouped = lessons.filter((lesson) => !lesson.moduleId || !modules.some((courseModule) => courseModule.id === lesson.moduleId));

  return <div className="prototype-course-detail">
    <section className="course-detail-hero" id="overview"><div className="container course-detail-grid">
      <div className="course-detail-copy">
        <Link className="back-link" href={`/${locale}/formations`}>
          {ar ? "→ " : "← "}{ar ? "كل الدورات" : en ? "All courses" : "Toutes les formations"}
        </Link>
        <div className="course-detail-labels">
          <span>{localizeCourseCategory(course.category, locale)}</span>
          <span>{localizeCourseMode(course.mode, locale)}</span>
          <span>{localizeCourseLevel(course.level, locale)}</span>
        </div>
        <h1>{title}</h1>
        <p>{summary || description}</p>
        <div className="course-info-row">
          <span>
            <Icon name="clock" size={18}/>
            <bdi dir="ltr">{Math.round(course.durationMinutes / 60)}</bdi> {ar ? "ساعة" : "h"}
          </span>
          {course.startAt ? <span><Icon name="calendar" size={18}/>{formatDate(course.startAt, locale)}</span> : null}
          <span><Icon name="user" size={18}/>{localizeTrainerName(course.trainerName, locale)}</span>
        </div>
      </div>
      <aside className="enroll-card premium-card enroll-card-human"><div className="enroll-photo"><Image src={getCourseVisual(course.slug)} alt="" fill sizes="(max-width: 560px) calc(100vw - 40px), (max-width: 760px) 520px, 330px"/><div className="enroll-photo-overlay" aria-hidden="true"/><span><Icon name="graduation" size={16}/>{ar ? "مسار مهني" : en ? "Professional pathway" : "Parcours professionnel"}</span></div><div className="price-stack"><small>{ar ? "سعر المسار" : en ? "Course price" : "Tarif du parcours"}</small><strong className="enroll-price">{course.priceMillimes === 0 ? (ar ? "مجاني" : en ? "Free" : "Gratuit") : formatMillimes(course.priceMillimes, locale)}</strong></div>{enrolled ? <div className="course-enroll-actions"><Link className="btn btn-primary btn-block" href={`/${locale}/apprendre/${course.slug}`}><Icon name="play" size={18}/>{ar ? "متابعة الدورة" : en ? "Continue course" : "Continuer la formation"}</Link><Link className="btn btn-secondary btn-block" href={`/${locale}/apprendre/${course.slug}#questions`}><Icon name="mail" size={17}/>{ar ? "اطرح سؤالاً" : en ? "Ask a question" : "Poser une question"}</Link></div> : <CheckoutButton itemType="course" itemId={course.id} locale={locale} capabilities={getPaymentCapabilities()} label={course.priceMillimes === 0 ? (ar ? "الالتحاق مجانًا" : en ? "Enroll for free" : "Accéder gratuitement") : (ar ? "التسجيل والدفع" : en ? "Enroll and pay" : "S’inscrire et payer")}/>}<p className="small-muted"><Icon name="shield" size={15}/>{ar ? "يُفعّل الوصول فقط بعد تأكيد الدفع على الخادم" : en ? "Access is activated only after server-side payment confirmation" : "Accès activé uniquement après validation serveur du paiement"}</p>
        <a className="prototype-secondary prototype-program-link" href="#programme">{ar ? "عرض البرنامج" : en ? "View programme" : "Voir le programme"}</a>
      </aside>
    </div></section>

    <nav className="container course-detail-tabs" aria-label={ar ? "محتوى الدورة" : en ? "Course content" : "Contenu de la formation"}><a href="#objectifs">{ar ? "الأهداف" : en ? "Objectives" : "Objectifs"}</a><a href="#programme">{ar ? "البرنامج" : en ? "Programme" : "Programme"}</a><a href="#trainer">{ar ? "المكوّن" : en ? "Trainer" : "Formateur"}</a>{enrolled ? <Link href={`/${locale}/apprendre/${course.slug}#questions`}>{ar ? "الأسئلة" : en ? "Questions" : "Questions"}</Link> : null}</nav>

    {preview ? <section className="section section-tight"><div className="container preview-showcase"><div><span className="eyebrow">{ar ? "معاينة مجانية" : "Aperçu gratuit"}</span><h2>{ar ? "شاهد نموذجًا من تجربة التعلم" : "Découvrez l’expérience avant de vous inscrire"}</h2><p>{ar ? "هذه معاينة محددة من المسار؛ الوصول الكامل يخضع للتسجيل وحقوق المحتوى." : "Cet aperçu est volontairement limité ; le parcours complet reste protégé par l’inscription et les droits d’accès."}</p></div>{preview.mediaProvider === "youtube" && preview.mediaRef ? <YoutubeLessonPlayer videoId={preview.mediaRef} title={ar ? preview.titleAr : preview.titleFr} locale={locale}/> : <video className="preview-video" controls preload="metadata" poster="/demo/video-poster.svg"><source src={preview.videoUrl!} type="video/mp4"/></video>}</div></section> : null}

    <section className="section"><div className="container detail-content-grid"><article className="prose-card" id="objectifs"><span className="eyebrow">{ar ? "الأهداف" : en ? "Learning objectives" : "Objectifs pédagogiques"}</span><h2>{ar ? "في نهاية المسار ستكون قادرًا على" : en ? "What you will be able to apply" : "À l’issue du parcours, vous saurez"}</h2>{summary && summary !== description && <p className="prototype-course-description">{description}</p>}<ul className="check-list">{objectives.map((objective) => <li key={objective}><span><Icon name="check" size={16}/></span>{objective}</li>)}</ul><h2 id="programme">{ar ? "البرنامج" : en ? "Programme" : "Programme"}</h2>
      <div className="course-program-modules">{moduleGroups.map(({ module, lessons: moduleLessons }) => <section className="course-program-module" key={module.id}><header><span>{ar ? `الوحدة ${module.position}` : `Module ${module.position}`}</span><h3>{ar ? module.titleAr : module.titleFr}</h3><p>{ar ? module.descriptionAr : module.descriptionFr}</p></header><div className="module-list">{moduleLessons.map((lesson) => <div key={lesson.id}><span>{lesson.position}</span><strong>{ar ? lesson.titleAr : lesson.titleFr}</strong><small><bdi dir="ltr">{Math.max(1, Math.round(lesson.durationSeconds / 60))}</bdi> {ar ? "دقيقة" : "min"} {lesson.preview ? `· ${ar ? "معاينة" : "aperçu"}` : ""}</small></div>)}</div></section>)}{ungrouped.length ? <section className="course-program-module"><header><h3>{ar ? "دروس إضافية" : "Leçons complémentaires"}</h3></header><div className="module-list">{ungrouped.map((lesson) => <div key={lesson.id}><span>{lesson.position}</span><strong>{ar ? lesson.titleAr : lesson.titleFr}</strong><small><bdi dir="ltr">{Math.max(1, Math.round(lesson.durationSeconds / 60))}</bdi> {ar ? "دقيقة" : "min"}</small></div>)}</div></section> : null}</div>
    </article><aside className="detail-aside" id="trainer"><div className="info-card"><h3>{ar ? "يشمل المسار" : en ? "Included" : "Inclus"}</h3><p><Icon name="play" size={18}/>{ar ? "فيديوهات ودروس منظمة" : en ? "Structured videos and lessons" : "Vidéos et leçons structurées"}</p><p><Icon name="book" size={18}/>{ar ? "وثائق وموارد" : en ? "Documents and resources" : "Documents et ressources"}</p><p><Icon name="chart" size={18}/>{ar ? "حفظ التقدم تلقائيًا" : en ? "Saved learning progress" : "Progression sauvegardée"}</p><p><Icon name="award" size={18}/>{ar ? "شهادة عند الإتمام" : en ? "Certificate after completion" : "Certificat à la réussite"}</p></div><div className="info-card course-trainer-card"><span><Icon name="user" size={20}/></span><div><small>{ar ? "المكوّن" : en ? "Trainer" : "Formateur"}</small><h3>{localizeTrainerName(course.trainerName, locale)}</h3></div></div></aside></div></section>
  </div>;
}
