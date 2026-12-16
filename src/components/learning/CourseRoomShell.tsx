"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { BookOpen, X } from "lucide-react";

const FOCUS_STORAGE_KEY = "anei:lesson-focus-mode";
const SYLLABUS_STORAGE_KEY = "anei:lesson-syllabus-collapsed";
const STORAGE_CHANGE_EVENT = "anei:course-room-pref-change";

function subscribeCoursePrefs(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(STORAGE_CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(STORAGE_CHANGE_EVENT, callback);
  };
}

function readFocusStored(): boolean {
  try {
    return window.localStorage.getItem(FOCUS_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function readSyllabusStored(): boolean {
  try {
    return window.localStorage.getItem(SYLLABUS_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function writeCoursePref(key: string, value: boolean) {
  try {
    window.localStorage.setItem(key, value ? "true" : "false");
    window.dispatchEvent(new CustomEvent(STORAGE_CHANGE_EVENT));
  } catch {
    // ignore
  }
}

export interface CourseRoomContextValue {
  isFocusMode: boolean;
  setFocusMode: (next: boolean) => void;
  toggleFocusMode: () => void;
  syllabusCollapsed: boolean;
  setSyllabusCollapsed: (next: boolean) => void;
  toggleSyllabus: () => void;
}

const CourseRoomContext = createContext<CourseRoomContextValue | null>(null);

export function useCourseRoomOptional(): CourseRoomContextValue | null {
  return useContext(CourseRoomContext);
}

interface CourseRoomShellProps {
  locale: string;
  courseTitle: string;
  initialFocusMode: boolean;
  className?: string;
  children: ReactNode;
}

export function CourseRoomShell({
  locale,
  courseTitle,
  initialFocusMode,
  className,
  children,
}: CourseRoomShellProps) {
  const ar = locale === "ar";
  const isFocusMode = useSyncExternalStore(
    subscribeCoursePrefs,
    () => (readFocusStored()),
    () => initialFocusMode,
  );
  const syllabusCollapsed = useSyncExternalStore(
    subscribeCoursePrefs,
    readSyllabusStored,
    () => false,
  );
  const focusHistoryActiveRef = useRef(false);

  // Sync URL ?mode=focus on initial mount if requested via link
  useEffect(() => {
    if (initialFocusMode && !readFocusStored()) {
      writeCoursePref(FOCUS_STORAGE_KEY, true);
    }
  }, [initialFocusMode]);

  // Broadcast course title for StudentTopbar breadcrumb
  useEffect(() => {
    try {
      window.dispatchEvent(
        new CustomEvent("anei:course-breadcrumb", { detail: { title: courseTitle } }),
      );
    } catch {
      // ignore
    }
  }, [courseTitle]);

  const applyFocusUrlAndStorage = useCallback((next: boolean) => {
    writeCoursePref(FOCUS_STORAGE_KEY, next);

    try {
      const url = new URL(window.location.href);
      if (next) {
        url.searchParams.set("mode", "focus");
      } else {
        url.searchParams.delete("mode");
      }
      const nextUrl = `${url.pathname}${url.search}${url.hash}`;
      const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextUrl !== currentUrl) {
        if (next) {
          window.history.pushState({ ...(window.history.state ?? {}), __aneiFocus: true }, "", nextUrl);
          focusHistoryActiveRef.current = true;
        } else {
          window.history.replaceState(window.history.state, "", nextUrl);
          focusHistoryActiveRef.current = false;
        }
      }
    } catch {
      // ignore
    }
  }, []);

  const setFocusMode = useCallback(
    (next: boolean) => {
      applyFocusUrlAndStorage(next);
    },
    [applyFocusUrlAndStorage],
  );

  const toggleFocusMode = useCallback(() => {
    applyFocusUrlAndStorage(!readFocusStored());
  }, [applyFocusUrlAndStorage]);

  const setSyllabusCollapsed = useCallback((next: boolean) => {
    writeCoursePref(SYLLABUS_STORAGE_KEY, next);
  }, []);

  const toggleSyllabus = useCallback(() => {
    writeCoursePref(SYLLABUS_STORAGE_KEY, !readSyllabusStored());
  }, []);

  // Apply html[data-lesson-focus="true"] and handle Escape + Back navigation
  useEffect(() => {
    const root = document.documentElement;
    if (isFocusMode) {
      root.setAttribute("data-lesson-focus", "true");
    } else {
      root.removeAttribute("data-lesson-focus");
    }

    return () => {
      root.removeAttribute("data-lesson-focus");
    };
  }, [isFocusMode]);

  useEffect(() => {
    if (!isFocusMode) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Do not exit focus mode if native/stage fullscreen or an open modal/menu handles Escape first
      if (document.fullscreenElement || document.querySelector(".lesson-stage-shell.is-fullscreen")) {
        return;
      }
      const openMenuOrDialog = document.querySelector(
        "[role='dialog'][data-state='open'], .lesson-player-settings-sheet, .lesson-stage-compact-menu",
      );
      if (openMenuOrDialog) return;
      e.preventDefault();
      setFocusMode(false);
    };

    const handlePopState = () => {
      const url = new URL(window.location.href);
      if (url.searchParams.get("mode") !== "focus") {
        focusHistoryActiveRef.current = false;
        writeCoursePref(FOCUS_STORAGE_KEY, false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("popstate", handlePopState);
    };
  }, [isFocusMode, setFocusMode]);

  // Listen for imperative toggle events
  useEffect(() => {
    const onToggleFocus = () => toggleFocusMode();
    const onToggleSyllabus = () => toggleSyllabus();
    window.addEventListener("anei:toggle-focus-mode", onToggleFocus);
    window.addEventListener("anei:toggle-syllabus", onToggleSyllabus);
    return () => {
      window.removeEventListener("anei:toggle-focus-mode", onToggleFocus);
      window.removeEventListener("anei:toggle-syllabus", onToggleSyllabus);
    };
  }, [toggleFocusMode, toggleSyllabus]);

  const ctx = useMemo<CourseRoomContextValue>(
    () => ({
      isFocusMode,
      setFocusMode,
      toggleFocusMode,
      syllabusCollapsed,
      setSyllabusCollapsed,
      toggleSyllabus,
    }),
    [isFocusMode, setFocusMode, toggleFocusMode, syllabusCollapsed, setSyllabusCollapsed, toggleSyllabus],
  );

  const exitLabel = ar ? "إنهاء وضع التركيز" : locale === "en" ? "Exit focus mode" : "Quitter le mode concentration";

  return (
    <CourseRoomContext.Provider value={ctx}>
      <div
        className={[
          "course-room coursera-style",
          isFocusMode ? "is-focus-mode" : "",
          syllabusCollapsed ? "is-syllabus-collapsed" : "",
          className ?? "",
        ]
          .filter(Boolean)
          .join(" ")}
        data-course-room-title={courseTitle}
        data-focus-mode={isFocusMode ? "true" : "false"}
        data-syllabus-collapsed={syllabusCollapsed ? "true" : "false"}
      >
        {isFocusMode && (
          <button
            type="button"
            className="course-focus-floating-exit"
            onClick={() => setFocusMode(false)}
            data-focus-exit
            aria-label={exitLabel}
          >
            <X size={16} aria-hidden="true" />
            <span>{exitLabel}</span>
          </button>
        )}
        {children}
      </div>
    </CourseRoomContext.Provider>
  );
}

export function CourseSyllabusToggleButton({ locale }: { locale: string }) {
  const ctx = useCourseRoomOptional();
  if (!ctx) return null;
  const ar = locale === "ar";
  const en = locale === "en";
  const label = ctx.syllabusCollapsed
    ? ar
      ? "إظهار البرنامج"
      : en
        ? "Show outline"
        : "Afficher le programme"
    : ar
      ? "طيّ البرنامج"
      : en
        ? "Hide outline"
        : "Masquer le programme";

  return (
    <button
      type="button"
      className="course-syllabus-toggle-btn"
      data-syllabus-toggle
      aria-expanded={!ctx.syllabusCollapsed}
      aria-controls="programme"
      onClick={() => ctx.toggleSyllabus()}
      title={label}
    >
      <BookOpen size={15} aria-hidden="true" />
      <span>{ar ? "البرنامج" : en ? "Outline" : "Programme"}</span>
    </button>
  );
}

