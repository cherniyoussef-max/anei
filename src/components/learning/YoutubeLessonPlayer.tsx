"use client";

import { useEffect, useRef } from "react";
import { FastForward } from "lucide-react";
import type { Locale } from "@/types";
import { YoutubePlayer } from "@/components/learning/YoutubePlayer";
import { useLessonStageOptional } from "./LessonStageContext";

/** Public/preview lessons only. videoId is already validated/canonicalized server-side (canonicalYoutubeId) before it reaches this component. */
export function YoutubeLessonPlayer({
  videoId,
  title,
  locale,
  onVideoEnded,
  onSkipVideo,
}: {
  videoId: string;
  title: string;
  locale: Locale;
  onVideoEnded?: () => void;
  onSkipVideo?: () => void;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  const stageCtx = useLessonStageOptional();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const canSkip = Boolean(stageCtx?.hasRecall || stageCtx?.hasPractice || onSkipVideo);
  const shouldListen = Boolean(stageCtx || onVideoEnded);

  useEffect(() => {
    if (!shouldListen) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== "https://www.youtube-nocookie.com") return;
      let payload: { event?: string; info?: number | { playerState?: number } } | null = null;
      if (typeof event.data === "string") {
        try {
          payload = JSON.parse(event.data) as { event?: string; info?: number | { playerState?: number } };
        } catch {
          return;
        }
      } else if (event.data && typeof event.data === "object") {
        payload = event.data as { event?: string; info?: number | { playerState?: number } };
      }
      if (!payload) return;
      const ended =
        (payload.event === "onStateChange" && payload.info === 0) ||
        (payload.event === "infoDelivery" &&
          typeof payload.info === "object" &&
          payload.info !== null &&
          payload.info.playerState === 0);
      if (ended) {
        onVideoEnded?.();
        stageCtx?.notifyVideoEnded();
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onVideoEnded, shouldListen, stageCtx]);

  const handleLoad = () => {
    if (!shouldListen) return;
    try {
      iframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({ event: "listening" }),
        "https://www.youtube-nocookie.com",
      );
    } catch {
      // Ignore cross-origin postMessage readiness failures
    }
  };

  return (
    <div className="lesson-player">
      <YoutubePlayer
        videoId={videoId}
        title={title}
        enableJsApi={shouldListen}
        iframeRef={iframeRef}
        onLoad={handleLoad}
      />
      <div className="lesson-player-meta">
        <div>
          <strong>{title}</strong>
          <small>{ar ? "معاينة يوتيوب" : en ? "YouTube preview" : "Aperçu YouTube"}</small>
        </div>
        {canSkip && (
          <button
            type="button"
            className="lesson-video-skip"
            onClick={() => {
              onSkipVideo?.();
              stageCtx?.skipVideoToNextStage();
            }}
          >
            <FastForward size={15} aria-hidden="true" />
            <span>{ar ? "تجاوز الفيديو" : en ? "Skip video" : "Passer la vidéo"}</span>
          </button>
        )}
      </div>
    </div>
  );
}
