"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import { createLessonClock } from "./lesson-clock";

export { createLessonClock };

export type LessonStageId = "video" | "document" | "recall" | "quiz";

export type LessonStageContextValue = {
  clock: ReturnType<typeof createLessonClock>;
  activeStage: LessonStageId;
  stages: LessonStageId[];
  lessonTitle: string;
  currentChapterTitle: string | null;
  setCurrentChapterTitle: (title: string | null) => void;
  hasRecall: boolean;
  hasPractice: boolean;
  nextStageAfterVideo: LessonStageId | null;
  nextLessonHref?: string;
  nextLessonTitle?: string;
  nextLessonDurationMinutes?: number;
  nextLessonThumbnail?: string;
  assessmentHref?: string;
  goToStage: (stage: LessonStageId, options?: { focusPanel?: boolean; scrollIntoView?: boolean }) => void;
  goToNextStep: () => void;
  notifyVideoEnded: () => void;
  skipVideoToNextStage: () => void;
  videoEndedOpen: boolean;
  dismissVideoEnded: () => void;
  videoNearEnd: boolean;
  videoHasEnded: boolean;
  reportVideoProgress: (currentTime: number, duration: number) => void;
  isFullscreen: boolean;
  isImmersive: boolean;
  enterFullscreen: () => Promise<void>;
  exitFullscreen: (options?: { restoreFocus?: boolean }) => Promise<void>;
  toggleFullscreen: () => Promise<void>;
  videoOverlayHidden: boolean;
  fsIntroActive: boolean;
  reportVideoPlaying: (playing: boolean) => void;
  wakeVideoOverlay: () => void;
  toggleVideoOverlay: () => void;
  setVideoOverlayLock: (lockId: string, locked: boolean) => void;
  videoInteractionTick: number;
  notifyVideoInteraction: () => void;
};

export const LessonStageContext = createContext<LessonStageContextValue | null>(null);

export function useLessonStageOptional() {
  return useContext(LessonStageContext);
}

const idleClock = createLessonClock();

export function useLessonTime<T>(select: (seconds: number) => T, override?: number) {
  const clock = useLessonStageOptional()?.clock ?? idleClock;
  const snapshot = () => select(override ?? clock.read());
  return useSyncExternalStore(clock.subscribe, snapshot, snapshot);
}
