"use client";

import { createContext, useContext } from "react";

export type LessonStageId = "video" | "recall" | "quiz";

export type LessonStageContextValue = {
  activeStage: LessonStageId;
  stages: LessonStageId[];
  hasRecall: boolean;
  hasPractice: boolean;
  goToStage: (stage: LessonStageId, options?: { focusPanel?: boolean }) => void;
  notifyVideoEnded: () => void;
  skipVideoToNextStage: () => void;
};

export const LessonStageContext = createContext<LessonStageContextValue | null>(null);

export function useLessonStageOptional() {
  return useContext(LessonStageContext);
}
