"use client";

import { createContext, useContext } from "react";

export type LessonStageId = "video" | "document" | "recall" | "quiz";

export type LessonStageContextValue = {
  activeStage: LessonStageId;
  stages: LessonStageId[];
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
  isFullscreen: boolean;
  isImmersive: boolean;
  enterFullscreen: () => Promise<void>;
  exitFullscreen: (options?: { restoreFocus?: boolean }) => Promise<void>;
  toggleFullscreen: () => Promise<void>;
  videoOverlayHidden: boolean;
  reportVideoPlaying: (playing: boolean) => void;
  wakeVideoOverlay: () => void;
  setVideoOverlayLock: (lockId: string, locked: boolean) => void;
};

export const LessonStageContext = createContext<LessonStageContextValue | null>(null);

export function useLessonStageOptional() {
  return useContext(LessonStageContext);
}
