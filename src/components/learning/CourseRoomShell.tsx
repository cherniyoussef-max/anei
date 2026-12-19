"use client";

import {
  Activity,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { BookOpen, X } from "lucide-react";
import { useLinkStatus } from "next/link";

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
          window.history.pushState({ __aneiFocus: true }, "", nextUrl);
          focusHistoryActiveRef.current = true;
        } else {
          window.history.replaceState(null, "", nextUrl);
          focusHistoryActiveRef.current = false;
        }
      }
      if (next) {
        window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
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
      aria-label={label}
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


const narrowScreen = "(max-width: 900px)";
function subscribeWidth(callback: () => void) {
  const query = window.matchMedia(narrowScreen);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

function useCompactRoom() {
  return useSyncExternalStore(subscribeWidth, () => window.matchMedia(narrowScreen).matches, () => false);
}

export function CourseOutline({ children, lessonId }: { children: ReactNode; lessonId?: string }) {
  const compact = useCompactRoom();
  const collapsed = useCourseRoomOptional()?.syllabusCollapsed;
  const drawer = useRef<HTMLElement>(null);

  useEffect(() => {
    const list = drawer.current;
    const current = list?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!list || !current || compact || collapsed) return;
    const bounds = list.getBoundingClientRect();
    const row = current.getBoundingClientRect();
    if (row.bottom > bounds.bottom || row.top < bounds.top) {
      list.scrollTop += row.top - bounds.top - (bounds.height - row.height) / 2;
    }
  }, [compact, collapsed, lessonId]);

  return (
    <aside ref={drawer} className="course-syllabus-drawer" id="programme"
      role={compact ? "tabpanel" : undefined} tabIndex={compact ? 0 : undefined}
      aria-labelledby={compact ? "section-tab-programme" : "course-programme-title"}>
      {children}
    </aside>
  );
}

type Section = "overview" | "programme" | "notes" | "transcript" | "questions";

export function CourseSections({
  locale, children, notes, transcript, discussion,
}: {
  locale: string;
  children: ReactNode;
  notes?: ReactNode;
  transcript?: ReactNode;
  discussion: ReactNode;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  const compact = useCompactRoom();
  const [selected, setSelected] = useState<Section>("overview");
  const tabs = useRef<HTMLDivElement>(null);
  const room = useCourseRoomOptional();
  const setFocusMode = room?.setFocusMode;
  const available: { id: Section; label: string; content?: ReactNode }[] = [
    { id: "overview", label: ar ? "نظرة عامة" : en ? "Overview" : "Aperçu", content: children },
    { id: "programme", label: ar ? "خطة الدورة" : en ? "Course outline" : "Plan du cours" },
    { id: "notes", label: ar ? "ملاحظاتي" : "Notes", content: notes },
    { id: "transcript", label: ar ? "النص" : en ? "Transcript" : "Transcription", content: transcript },
    { id: "questions", label: ar ? "النقاش" : "Discussion", content: discussion },
  ];
  const sections = available.filter(({ id, content }) => id === "programme" ? compact : Boolean(content));
  const active = sections.some(section => section.id === selected) ? selected : "overview";
  const heading = ar ? "أقسام الدورة" : en ? "Course sections" : "Sections de la formation";

  useEffect(() => {
    const syncHash = () => {
      const id = window.location.hash.slice(1);
      if (id === "notes" || id === "transcript" || id === "questions" || id === "programme") {
        setSelected(id);
      } else if (["overview", "practice", "assessments", "takeaways"].includes(id)) {
        setSelected("overview");
      } else return;
      requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "nearest" }));
    };
    const openNotes = () => {
      if (!notes) return;
      if (readFocusStored()) setFocusMode?.(false);
      setSelected("notes");
      requestAnimationFrame(() => document.getElementById("new-lesson-note-input")?.focus());
    };
    syncHash();
    window.addEventListener("hashchange", syncHash);
    window.addEventListener("anei:add-note-shortcut", openNotes);
    return () => {
      window.removeEventListener("hashchange", syncHash);
      window.removeEventListener("anei:add-note-shortcut", openNotes);
    };
  }, [setFocusMode, notes]);

  function select(id: Section) {
    setSelected(id);
    const hash = id === "overview" ? "" : "#" + id;
    window.history.replaceState(null, "", window.location.pathname + window.location.search + hash);
    document.getElementById("section-tab-" + id)?.focus({ preventScroll: true });
  }

  useEffect(() => {
    const button = tabs.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    const list = tabs.current;
    if (!button || !list) return;
    const bounds = list.getBoundingClientRect();
    const rect = button.getBoundingClientRect();
    if (rect.left < bounds.left) list.scrollLeft += rect.left - bounds.left;
    if (rect.right > bounds.right) list.scrollLeft += rect.right - bounds.right;
  }, [active]);

  return (
    <>
      <nav aria-label={heading}>
        <div ref={tabs} className="course-room-tabs" role="tablist" aria-label={heading}>
          {sections.map(({ id, label }, index) => (
            <button type="button" key={id} id={`section-tab-${id}`} role="tab"
              aria-selected={id === active} aria-controls={id === "programme" ? id : `section-${id}`}
              tabIndex={active === id ? 0 : -1}
              onClick={() => select(id)}
              onKeyDown={event => {
                const direction = ar ? -1 : 1;
                const target = {
                  // bidi-ok: keyboard arrows already flip with the reading direction above
                  ArrowLeft: index - direction, ArrowRight: index + direction,
                  Home: 0, End: sections.length - 1,
                }[event.key];
                if (target === undefined) return;
                event.preventDefault();
                event.stopPropagation();
                select(sections[(target + sections.length) % sections.length].id);
              }}>
              {label}
            </button>
          ))}
        </div>
      </nav>
      {sections.map(({ id, content }) => id !== "programme" && (
        <div key={id} id={`section-${id}`} className="course-section-panel"
          hidden={active !== id} role="tabpanel" tabIndex={0} aria-labelledby={`section-tab-${id}`}>
          <Activity mode={active === id ? "visible" : "hidden"}>{content}</Activity>
        </div>
      ))}
    </>
  );
}

/** Thin bar on the clicked outline row until the next lesson arrives. Always rendered, so the row never resizes. */
export function OutlineLinkPending() {
  const { pending } = useLinkStatus();
  return <span aria-hidden="true" className="course-syllabus-item-pending" data-pending={pending ? "true" : undefined} />;
}
