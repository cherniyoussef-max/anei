"use client";

import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import type { TranscriptCue } from "@/lib/lesson-transcript";

type Transcript = { language: string; cues: TranscriptCue[] };

function applyRate(media: HTMLVideoElement | null, rate: number) {
  if (media) media.playbackRate = rate;
}

function stepVideo(media: HTMLVideoElement | null, delta: number) {
  if (media && Number.isFinite(media.duration)) {
    media.currentTime = Math.max(0, Math.min(media.duration, media.currentTime + delta));
  }
}

export function useLessonVideoControls(video: RefObject<HTMLVideoElement | null>, transcript?: Transcript | null) {
  const [rate, setRate] = useState(1);
  const [holding, setHolding] = useState(false);
  const [captionMode, setCaptionMode] = useState(false);
  const gesture = useRef<{ pointer: number; x: number; y: number; timer: ReturnType<typeof setTimeout>; previousRate?: number } | null>(null);
  const suppressClick = useRef(false);
  const captionTrack = useRef<{ video: HTMLVideoElement; track: TextTrack; transcript: Transcript } | null>(null);

  useEffect(() => {
    const media = video.current;
    return () => {
      const active = gesture.current;
      if (!active) return;
      clearTimeout(active.timer);
      if (media && active.previousRate !== undefined) media.playbackRate = active.previousRate;
      gesture.current = null;
    };
  }, [video]);

  function setSpeed(value: number) {
    applyRate(video.current, value);
  }

  function seekBy(delta: number) {
    stepVideo(video.current, delta);
  }

  function finishHold(pointer: number) {
    const active = gesture.current;
    if (!active || active.pointer !== pointer) return;
    clearTimeout(active.timer);
    if (active.previousRate !== undefined) {
      setSpeed(active.previousRate);
      setHolding(false);
    }
    gesture.current = null;
  }

  function startHold(event: PointerEvent<HTMLVideoElement>) {
    const media = event.currentTarget;
    if (!event.isPrimary || event.pointerType !== "touch") return;
    suppressClick.current = false;
    if (media.paused) return;
    const pointer = event.pointerId;
    const timer = setTimeout(() => {
      const active = gesture.current;
      if (!active || active.pointer !== pointer || media.paused) return;
      active.previousRate = media.playbackRate;
      media.playbackRate = 1.5;
      suppressClick.current = true;
      setHolding(true);
    }, 350);
    gesture.current = { pointer, x: event.clientX, y: event.clientY, timer };
  }

  function prepareCaptions(media: HTMLVideoElement) {
    if (!transcript?.cues.length || typeof VTTCue === "undefined") return;
    const previous = captionTrack.current;
    if (previous?.video === media && previous.transcript.language === transcript.language) return;
    if (previous) previous.track.mode = "disabled";
    const label = transcript.language === "ar" ? "العربية" : transcript.language === "en" ? "English" : "Français";
    const track = media.addTextTrack("captions", label, transcript.language);
    transcript.cues.forEach(({ start, end, text }) => track.addCue(new VTTCue(start, end, text)));
    track.mode = captionMode ? "showing" : "disabled";
    captionTrack.current = { video: media, track, transcript };
  }

  function toggleCaptions() {
    if (!video.current || !transcript?.cues.length) return;
    prepareCaptions(video.current);
    const track = captionTrack.current?.track;
    if (!track) return;
    track.mode = track.mode === "showing" ? "disabled" : "showing";
    setCaptionMode(track.mode === "showing");
  }

  return {
    rate, holding, captionMode, setSpeed, seekBy, prepareCaptions, toggleCaptions,
    bindings: {
      onRateChange: (event: React.SyntheticEvent<HTMLVideoElement>) => setRate(event.currentTarget.playbackRate),
      onPointerDown: startHold,
      onPointerMove: (event: PointerEvent<HTMLVideoElement>) => {
        const active = gesture.current;
        if (active && Math.hypot(event.clientX - active.x, event.clientY - active.y) > 12) finishHold(event.pointerId);
      },
      onPointerUp: (event: PointerEvent<HTMLVideoElement>) => finishHold(event.pointerId),
      onPointerCancel: (event: PointerEvent<HTMLVideoElement>) => finishHold(event.pointerId),
      onPointerLeave: (event: PointerEvent<HTMLVideoElement>) => finishHold(event.pointerId),
    },
    consumeHoldClick() {
      const done = suppressClick.current;
      suppressClick.current = false;
      return done;
    },
  };
}
