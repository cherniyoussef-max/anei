"use client";

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { Locale } from "@/types";
import { YoutubePlayer } from "./YoutubePlayer";
import { clearNextLessonVideoAutoplay, hasPendingNextLessonAutoplay } from "./useLessonVideoControls";
import { PlayerFrame } from "./player/PlayerFrame";
import { usePlayback, type Choice, type MediaActions, type PlayerOptions } from "./player/usePlayback";
import { clamp } from "./player/playback";

const YOUTUBE_ORIGIN = "https://www.youtube-nocookie.com";

type Props = PlayerOptions & {
  videoId: string;
  lessonId?: string;
  title: string;
  locale: Locale;
  initialSeconds?: number;
  nextLessonHref?: string;
  nextLessonTitle?: string;
  assessmentHref?: string;
  onVideoEnded?: () => void;
  onSkipVideo?: () => void;
};

// Only public/preview lessons use this server-validated, privacy-enhanced embed.
// Use the lazy iframe's own API instead of loading a second global SDK.
export function YoutubeLessonPlayer(props: Props) {
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(n => n + 1), []);
  return <YoutubeSession key={props.videoId + ":" + attempt} {...props} retry={retry} />;
}

type Caption = { languageCode: string; languageName?: string; displayName?: string };
type Info = {
  currentTime?: number;
  duration?: number;
  playerState?: number;
  volume?: number;
  muted?: boolean;
  captions?: { tracklist?: Caption[]; track?: Caption };
};

function YoutubeSession({ videoId, lessonId = videoId, initialSeconds = 0, title, locale, onVideoEnded,
  retry, ...props }: Props & { retry: () => void }) {
  const iframe = useRef<HTMLIFrameElement>(null);
  const state = usePlayback(lessonId, props.learnerId);
  const { setMuted, setVolume, setAutoMuted, clock } = state;
  const [tracks, setTracks] = useState<Caption[]>([]);
  const [selected, setSelected] = useState(-1);
  const lastState = useRef<number | undefined>(undefined);
  const total = useRef(0);
  const started = useRef(false);
  const send = useCallback((func: string, args: unknown[] = []) => {
    iframe.current?.contentWindow?.postMessage(JSON.stringify({ event: "command", func, args }), YOUTUBE_ORIGIN);
  }, []);
  const media = useMemo<MediaActions>(() => ({
    play: () => send("playVideo"),
    pause: () => send("pauseVideo"),
    seek: seconds => send("seekTo", [seconds, true]),
    setRate: value => send("setPlaybackRate", [value]),
    setMuted(value) { setMuted(value); send(value ? "mute" : "unMute"); },
    setVolume(value) {
      send("setVolume", [Math.round(value * 100)]);
      send("unMute");
      setMuted(false);
      setVolume(value);
    },
    retry,
  }), [retry, send, setMuted, setVolume]);

  const receive = useEffectEvent((event: MessageEvent) => {
    if (event.origin !== YOUTUBE_ORIGIN || !iframe.current || event.source !== iframe.current.contentWindow) return;
    let payload: { event?: string; info?: number | Info };
    try { payload = typeof event.data === "string" ? JSON.parse(event.data) : event.data; }
    catch { return; }
    if (!payload || typeof payload !== "object") return;
    if (payload.event === "onError") { state.pause(); state.setError(true); return; }
    const info = payload.info;
    const data = typeof info === "object" && info ? info : null;
    const status = payload.event === "onStateChange" && typeof info === "number" ? info : data?.playerState;
    if (data && (payload.event === "infoDelivery" || payload.event === "initialDelivery")) {
      if (data.duration && Number.isFinite(data.duration) && data.duration > 0 && data.duration !== total.current) {
        total.current = data.duration;
        state.ready(data.duration, initialSeconds, media);
      }
      if (typeof data.currentTime === "number" && (lastState.current === 1 || data.currentTime > 0)) {
        state.progress(data.currentTime, total.current, status !== 1 && lastState.current !== 1);
      }
      if (typeof data.muted === "boolean") {
        setMuted(data.muted);
        if (!data.muted) setAutoMuted(false);
      }
      if (typeof data.volume === "number") setVolume(clamp(data.volume / 100));
      const list = data.captions?.tracklist;
      if (Array.isArray(list)) setTracks(list.filter(track => typeof track?.languageCode === "string"));
      const track = data.captions?.track;
      if (track) setSelected((list ?? tracks).findIndex(item => item.languageCode === track.languageCode));
    }
    if (payload.event === "onReady" || payload.event === "initialDelivery") {
      state.setBuffering(false);
      if (!started.current) {
        started.current = true;
        send("loadModule", ["captions"]);
        if (hasPendingNextLessonAutoplay()) {
          // Iframes only allow muted autoplay after a soft navigation; offer sound.
          clearNextLessonVideoAutoplay();
          media.setMuted(true);
          setAutoMuted(true);
          media.play();
        }
      }
    }
    if (typeof status !== "number" || status === lastState.current) return;
    lastState.current = status;
    state.setBuffering(status === 3);
    if (status === 1) state.start();
    if (status === 2) state.pause();
    if (status === 0) { state.finish(); onVideoEnded?.(); }
  });

  useEffect(() => {
    const listener = (event: MessageEvent) => receive(event);
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, []);

  useEffect(() => {
    function seek(event: Event) {
      const seconds = (event as CustomEvent<{ seconds?: number }>).detail?.seconds;
      if (typeof seconds !== "number" || !Number.isFinite(seconds)) return;
      const value = clamp(seconds, total.current);
      media.seek(value);
      clock.update(value);
    }
    window.addEventListener("anei:seek-video", seek);
    return () => window.removeEventListener("anei:seek-video", seek);
  }, [clock, media]);

  const options: Choice[] = tracks.map((track, index) => ({
    label: track.displayName || track.languageName || track.languageCode, index,
  }));
  return <div className="lesson-player">
    <PlayerFrame {...props} lessonId={lessonId} title={title} locale={locale} media={media} state={state}
      captions={{ options, selected, select(index) {
        send("setOption", ["captions", "track", tracks[index] ?? {}]);
        setSelected(index);
      } }}
      onSizeChange={size => send("setOption", ["captions", "fontSize", size - 1])}>
      <YoutubePlayer videoId={videoId} title={title} className="course-video lesson-video-media"
        enableJsApi iframeRef={iframe} onLoad={() => {
          iframe.current?.contentWindow?.postMessage(
            JSON.stringify({ event: "listening", id: lessonId, channel: "widget" }), YOUTUBE_ORIGIN);
          for (const name of ["onReady", "onStateChange", "onError", "onApiChange"]) send("addEventListener", [name]);
        }} />
    </PlayerFrame>
    {!state.stage && <div className="lesson-player-meta"><div><strong>{title}</strong>
      <small>{locale === "ar" ? "معاينة يوتيوب" : locale === "en" ? "YouTube preview" : "Aperçu YouTube"}</small>
    </div></div>}
  </div>;
}
