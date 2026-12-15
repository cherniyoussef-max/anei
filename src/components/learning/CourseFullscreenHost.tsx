"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import { usePathname } from "next/navigation";

export const COURSE_FULLSCREEN_STORAGE_KEY = "anei:lesson-stage-fullscreen";
const COURSE_FULLSCREEN_EVENT = "anei:course-fullscreen-change";

type CourseFullscreenHostContextValue = {
  hostRef: RefObject<HTMLDivElement | null>;
  courseSlug: string;
};

const CourseFullscreenHostContext = createContext<CourseFullscreenHostContextValue | null>(null);

export function useCourseFullscreenHostOptional() {
  return useContext(CourseFullscreenHostContext);
}

export function emitCourseFullscreenChange(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(COURSE_FULLSCREEN_EVENT));
}

export function subscribeCourseFullscreen(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onChange = () => callback();
  window.addEventListener(COURSE_FULLSCREEN_EVENT, onChange);
  document.addEventListener("fullscreenchange", onChange);
  document.addEventListener("webkitfullscreenchange", onChange);
  return () => {
    window.removeEventListener(COURSE_FULLSCREEN_EVENT, onChange);
    document.removeEventListener("fullscreenchange", onChange);
    document.removeEventListener("webkitfullscreenchange", onChange);
  };
}

export function readPersistedCourseFullscreenSlug(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(COURSE_FULLSCREEN_STORAGE_KEY);
    return raw && raw.trim().length > 0 ? raw : null;
  } catch {
    return null;
  }
}

export function hasPersistedCourseFullscreen(courseSlug?: string): boolean {
  const stored = readPersistedCourseFullscreenSlug();
  if (!stored) return false;
  if (!courseSlug) return true;
  return stored === courseSlug;
}

export function markCourseFullscreenPersisted(courseSlug?: string): void {
  if (typeof window === "undefined") return;
  const value = courseSlug && courseSlug.trim().length > 0 ? courseSlug : "1";
  try {
    window.sessionStorage.setItem(COURSE_FULLSCREEN_STORAGE_KEY, value);
  } catch {
    // Ignore storage access errors in restricted environments
  }
  document.documentElement.dataset.lessonFullscreen = "true";
  emitCourseFullscreenChange();
}

export function clearCourseFullscreenPersisted(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(COURSE_FULLSCREEN_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  delete document.documentElement.dataset.lessonFullscreen;
  emitCourseFullscreenChange();
}

export function CourseFullscreenHost({
  slug,
  children,
}: {
  slug: string;
  children: ReactNode;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const pathname = usePathname();

  // Exit lesson fullscreen if navigating to a sub-route like the final assessment (/quiz/[id])
  useEffect(() => {
    if (!pathname) return;
    const isLessonRoomPath = pathname.includes(`/apprendre/${slug}`) && !pathname.includes("/quiz/");
    if (!isLessonRoomPath) {
      clearCourseFullscreenPersisted();
      const doc = document as Document & { webkitExitFullscreen?: () => Promise<void> | void };
      if (document.fullscreenElement === hostRef.current) {
        void document.exitFullscreen?.().catch(() => {});
      } else if (doc.fullscreenElement && doc.webkitExitFullscreen) {
        void Promise.resolve(doc.webkitExitFullscreen()).catch(() => {});
      }
    }
  }, [pathname, slug]);

  // Clear persisted fullscreen and autoplay handoff flags when leaving the course completely
  useEffect(() => {
    return () => {
      const stored = readPersistedCourseFullscreenSlug();
      if (stored === slug || stored === "1") {
        clearCourseFullscreenPersisted();
      }
      try {
        window.sessionStorage.removeItem("anei:lesson-autoplay-start");
      } catch {
        // Ignore storage errors
      }
      if (typeof document !== "undefined" && document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => {});
      }
    };
  }, [slug]);

  const value = useMemo(
    () => ({
      hostRef,
      courseSlug: slug,
    }),
    [slug],
  );

  return (
    <CourseFullscreenHostContext.Provider value={value}>
      <div
        ref={hostRef}
        className="course-fullscreen-host"
        data-course-fullscreen-root="true"
      >
        {children}
      </div>
    </CourseFullscreenHostContext.Provider>
  );
}
