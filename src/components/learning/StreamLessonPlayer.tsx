"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type Hls from "hls.js";
import { Maximize, Minimize, SkipForward } from "lucide-react";
import { VideoLessonPlayer } from "./VideoLessonPlayer";
import { useLessonStageOptional } from "./LessonStageContext";
import { LessonPlaybackTelemetry } from "./lesson-playback-telemetry";
import { BufferIndicator } from "./player/PlayerFrame";
import { isSafeLessonHref, qualityChoices } from "./player/playback";
import type { CaptionSource, Choice, PlayerOptions } from "./player/usePlayback";
import type { TranscriptCue } from "@/lib/lesson-transcript";
import {
  sanitizeDirectVideoUrl,
  sanitizeStreamHlsUrl,
  sanitizeStreamIframeUrl,
} from "@/lib/security/url-allowlist";
import type { Locale } from "@/types";

type Playback =
  | { status: "loading" | "forbidden" | "unavailable" }
  | { status: "ready"; hlsUrl?: string; iframeUrl?: string; videoUrl?: string };

export function StreamLessonPlayer({
  lessonId, learnerId, modules, courseTitle, captionTracks,
  title,
  locale,
  initialSeconds = 0,
  initialWatchedSeconds,
  initiallyCompleted = false,
  transcript,
  nextLessonHref,
  nextLessonTitle,
  assessmentHref,
  onVideoEnded,
  onSkipVideo,
}: PlayerOptions & {
  captionTracks?: CaptionSource[];
  lessonId: string;
  title: string;
  locale: Locale;
  initialSeconds?: number;
  initialWatchedSeconds?: number;
  initiallyCompleted?: boolean;
  transcript?: { language: string; cues: TranscriptCue[] } | null;
  nextLessonHref?: string;
  nextLessonTitle?: string;
  assessmentHref?: string;
  onVideoEnded?: () => void;
  onSkipVideo?: () => void;
}) {
  const router = useRouter();
  const ar = locale === "ar";
  const en = locale === "en";
  const stage = useLessonStageOptional();
  // Each new <video> element (first mount, remount after "Retry") bumps
  // `mounted` so hls.js is attached to the element that is actually on screen.
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [mounted, setMounted] = useState(0);
  const attach = useCallback((element: HTMLVideoElement | null) => {
    videoRef.current = element;
    setMounted(n => n + 1);
  }, []);
  const [telemetry] = useState(() => new LessonPlaybackTelemetry(lessonId));
  const playerRef = useRef<Hls | null>(null);
  const position = useRef(initialSeconds);
  const [audioTracks, setAudioTracks] = useState<Choice[]>([]);
  const [audio, setAudio] = useState(-1);
  const [playback, setPlayback] = useState<Playback>({ status: "loading" });
  const [request, setRequest] = useState(0);
  const [fallback, setFallback] = useState(false);
  const [qualities, setQualities] = useState<Choice[]>([]);
  const [quality, setQuality] = useState(-1);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/learning/video/${lessonId}/playback`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 401 || response.status === 403) return setPlayback({ status: "forbidden" });
        if (!response.ok) return setPlayback({ status: "unavailable" });
        const raw = await response.json() as Omit<Extract<Playback, { status: "ready" }>, "status">;
        if (controller.signal.aborted) return;
        const hlsUrl = sanitizeStreamHlsUrl(raw.hlsUrl) ?? undefined;
        const iframeUrl = sanitizeStreamIframeUrl(raw.iframeUrl) ?? undefined;
        const videoUrl = sanitizeDirectVideoUrl(raw.videoUrl) ?? undefined;
        setPlayback(hlsUrl || iframeUrl || videoUrl
          ? { status: "ready", hlsUrl, iframeUrl, videoUrl }
          : { status: "unavailable" });
      } catch {
        if (!controller.signal.aborted) setPlayback({ status: "unavailable" });
      }
    }
    void load();
    return () => controller.abort();
  }, [lessonId, request]);

  const hlsUrl = playback.status === "ready" ? playback.hlsUrl : undefined;
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !hlsUrl || fallback) return;
    let disposed = false;

    async function connect(media: HTMLVideoElement, url: string) {
      try {
        // hls.js is only downloaded for Stream lessons, and only when needed.
        const { default: Player } = await import("hls.js");
        if (disposed) return;
        if (!Player.isSupported()) {
          if (media.canPlayType("application/vnd.apple.mpegurl")) media.src = url;
          else setFallback(true);
          return;
        }
        const player = new Player({ enableWorker: false, startPosition: position.current });
        playerRef.current = player;
        player.on(Player.Events.MANIFEST_PARSED, (_, manifest) => setQualities(qualityChoices(manifest.levels)));
        player.on(Player.Events.AUDIO_TRACKS_UPDATED, (_, { audioTracks }) => {
          setAudioTracks(audioTracks.map((track, index) => ({ label: track.name || track.lang || String(index + 1), index })));
        });
        player.on(Player.Events.AUDIO_TRACK_SWITCHED, (_, { id }) => setAudio(id));
        player.on(Player.Events.ERROR, (_, error) => {
          if (error.fatal) setFallback(true);
        });
        player.attachMedia(media);
        player.loadSource(url);
      } catch {
        if (!disposed) setFallback(true);
      }
    }

    void connect(video, hlsUrl);
    return () => {
      disposed = true;
      playerRef.current?.destroy();
      playerRef.current = null;
    };
  }, [mounted, hlsUrl, fallback]);

  const retry = useCallback(() => {
    setAudioTracks([]);
    setAudio(-1);
    setQualities([]);
    setQuality(-1);
    setFallback(false);
    setPlayback({ status: "loading" });
    setRequest(previous => previous + 1);
  }, []);

  if (playback.status === "loading") {
    return (
      <div className="relative aspect-video w-full bg-black" aria-busy="true" aria-label={ar ? "جارٍ تحميل الفيديو…" : en ? "Loading video…" : "Chargement de la vidéo…"}>
        <BufferIndicator locale={locale} />
        <span className="sr-only">{ar ? "جارٍ تحميل الفيديو…" : en ? "Loading video…" : "Chargement de la vidéo…"}</span>
      </div>
    );
  }

  if (playback.status !== "ready" || (fallback && !playback.iframeUrl)) {
    return (
      <div className="grid min-h-48 place-content-center gap-3 bg-slate-900 p-5 text-center text-white">
        <p role="status">
          {playback.status === "forbidden"
            ? ar ? "يتطلّب الفيديو التسجيل في الدورة." : en ? "Course enrollment is required." : "L’inscription à la formation est requise."
            : ar ? "الفيديو غير متاح حاليًا." : en ? "The video is currently unavailable." : "La vidéo est actuellement indisponible."}
        </p>
        {playback.status !== "forbidden" && (
          <button type="button" className="min-h-11 rounded border border-white/60 px-3" onClick={retry}>
            {ar ? "أعد المحاولة" : en ? "Retry" : "Réessayer"}
          </button>
        )}
      </div>
    );
  }

  const iframeUrl = playback.iframeUrl;
  const isIframeMode = fallback || (Boolean(iframeUrl) && !hlsUrl && !playback.videoUrl);
  if (isIframeMode) {
    // A provider iframe has no HTMLMediaElement. Leave its own playback controls usable.
    return <div className="lesson-player">
      <div className="lesson-video-stage relative overflow-hidden bg-black">
        <iframe src={iframeUrl} title={title} allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen className="lesson-video-media aspect-video w-full border-0" />
        <div className="lesson-video-top-overlay absolute top-2.5 end-2.5 flex gap-1">
          {stage && <button type="button" className="lesson-player-hud-btn bg-black/60" data-player-fullscreen-toggle
            onClick={() => void stage.toggleFullscreen()} aria-label={stage.isFullscreen
              ? ar ? "الخروج من ملء الشاشة" : en ? "Exit full screen" : "Quitter le plein écran"
              : ar ? "ملء الشاشة" : en ? "Full screen" : "Plein écran"}>
            {stage.isFullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
          </button>}
          {(stage?.nextStageAfterVideo || nextLessonHref || assessmentHref || onSkipVideo) &&
            <button type="button" className="lesson-player-hud-btn bg-black/60" data-player-skip-video
              aria-label={ar ? "تجاوز الفيديو" : en ? "Skip video" : "Passer la vidéo"}
              onClick={() => {
                onSkipVideo?.();
                if (stage) stage.skipVideoToNextStage();
                else {
                  const href = nextLessonHref || assessmentHref;
                  if (isSafeLessonHref(href)) router.push(href);
                }
              }}><SkipForward size={18} /></button>}
        </div>
      </div>
    </div>;
  }

  return <VideoLessonPlayer lessonId={lessonId} learnerId={learnerId} title={title} locale={locale}
    initialSeconds={initialSeconds} initiallyCompleted={initiallyCompleted} initialWatchedSeconds={initialWatchedSeconds}
    transcript={transcript} captionTracks={captionTracks} modules={modules} courseTitle={courseTitle}
    nextLessonHref={nextLessonHref} nextLessonTitle={nextLessonTitle} assessmentHref={assessmentHref}
    onSkipVideo={onSkipVideo} onVideoEnded={onVideoEnded} hideMetaBar videoUrl={hlsUrl ? undefined : playback.videoUrl}
    stream={{
      attach, telemetry, retry,
      onError: () => setFallback(true),
      onPosition: time => { position.current = time; },
      audio: {
        options: audioTracks, selected: audio,
        select(index) { if (playerRef.current) playerRef.current.audioTrack = index; },
      },
      quality: {
        options: qualities, selected: quality,
        select(index) {
          // -1 hands the choice back to hls.js adaptive bitrate ("Auto").
          if (playerRef.current) playerRef.current.nextLevel = index;
          setQuality(index);
        },
      },
    }}
  />;
}
