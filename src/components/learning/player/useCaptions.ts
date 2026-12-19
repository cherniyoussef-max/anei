import { useEffect, useState, type RefObject } from "react";
import type { TranscriptCue } from "@/lib/lesson-transcript";
import type { Selection } from "./usePlayback";

type Transcript = { language: string; cues: TranscriptCue[] };

export function useCaptions(video: RefObject<HTMLVideoElement | null>, transcript?: Transcript | null): Selection {
  const [tracks, setTracks] = useState<TextTrack[]>([]);
  const [selected, setSelected] = useState(-1);
  useEffect(() => {
    const media = video.current;
    if (!media) return;
    const list = media.textTracks;
    // Reuse the same cue track across Strict Mode remounts and server refreshes.
    if (transcript?.cues.length && typeof VTTCue !== "undefined") {
      const lang = transcript.language;
      const name = lang === "ar" ? "العربية" : lang === "en" ? "English" : "Français";
      const track = Array.from(list).find(t => t.kind === "captions" && t.label === name && t.language === lang)
        ?? media.addTextTrack("captions", name, lang);
      const mode = track.mode;
      track.mode = "hidden";
      for (const cue of Array.from(track.cues ?? [])) track.removeCue(cue);
      for (const { start, end, text } of transcript.cues) {
        if (Number.isFinite(start) && end > start && Number.isFinite(end)) track.addCue(new VTTCue(start, end, text));
      }
      track.mode = mode;
    }
    // hls.js renders manifest subtitles into the media's native TextTrackList.
    const sync = () => {
      const available = Array.from(list).filter(t => t.kind === "captions" || t.kind === "subtitles");
      setTracks(available);
      setSelected(available.findIndex(t => t.mode === "showing"));
    };
    sync();
    list.addEventListener("addtrack", sync);
    list.addEventListener("removetrack", sync);
    list.addEventListener("change", sync);
    return () => {
      list.removeEventListener("addtrack", sync);
      list.removeEventListener("removetrack", sync);
      list.removeEventListener("change", sync);
    };
  }, [transcript, video]);

  return {
    options: tracks.map((track, index) => ({ index, label: track.label || track.language || String(index + 1) })),
    selected,
    select(index) {
      tracks.forEach((track, i) => { track.mode = i === index ? "showing" : "disabled"; });
      setSelected(index);
    },
  };
}
