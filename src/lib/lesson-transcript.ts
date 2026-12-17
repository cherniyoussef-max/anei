import { stripHtmlTags } from "@/lib/security/plain-text";

export type TranscriptCue = { start: number; end: number; text: string };

function seconds(value: string) {
  const parts = value.replace(",", ".").split(":").map(Number);
  return parts.reduce((total, part) => total * 60 + part, 0);
}

const timing = /^((?:\d{2,}:)?[0-5]\d:[0-5]\d[.,]\d{3})\s+-->\s+((?:\d{2,}:)?[0-5]\d:[0-5]\d[.,]\d{3})(?:\s.*)?$/;

export function parseLessonTranscript(source: string): TranscriptCue[] {
  const blocks = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim().split(/\n[ \t]*\n+/);
  const cues: TranscriptCue[] = [];
  for (const block of blocks) {
    if (!block || /^(?:WEBVTT(?:\s|$)|NOTE(?:\s|$)|STYLE(?:\s|$)|REGION(?:\s|$))/.test(block)) continue;
    const lines = block.split("\n");
    const index = lines[0].includes("-->") ? 0 : 1;
    const match = lines[index]?.trim().match(timing);
    if (!match) throw new Error("INVALID_CUE");
    const start = seconds(match[1]);
    const end = seconds(match[2]);
    const text = stripHtmlTags(lines.slice(index + 1).join("\n")).trim();
    if (!text || end <= start || end > 86400 || text.length > 3000) throw new Error("INVALID_CUE");
    cues.push({ start, end, text });
  }
  if (!cues.length || cues.length > 2000) throw new Error("INVALID_CUE_COUNT");
  return cues.sort((a, b) => a.start - b.start || a.end - b.end);
}

export function formatLessonTranscript(cues: TranscriptCue[]) {
  const timestamp = (value: number) => {
    const ms = Math.round(value * 1000);
    return [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
      .map(part => String(part).padStart(2, "0")).join(":") + "." + String(ms % 1000).padStart(3, "0");
  };
  return `WEBVTT\n\n${cues.map(({ start, end, text }) => `${timestamp(start)} --> ${timestamp(end)}\n${text}`).join("\n\n")}`;
}
