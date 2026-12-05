"use client";

import { RotateCcw, RotateCw, Subtitles } from "lucide-react";
import type { Locale } from "@/types";

export function LessonPlaybackToolbar({ locale, rate, seekBy, setSpeed, captions, toggleCaptions }: {
  locale: Locale; rate: number; seekBy: (seconds: number) => void;
  setSpeed: (rate: number) => void; captions?: boolean; toggleCaptions?: () => void;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  const label = (fr: string, arabic: string, english: string) => ar ? arabic : en ? english : fr;
  const rates = [0.75, 1, 1.25, 1.5, 2];
  if (!rates.includes(rate)) rates.push(rate);

  return <div className="lesson-playback-toolbar" role="group" aria-label={label("Commandes vidéo", "أدوات الفيديو", "Video controls")}>
    <button type="button" onClick={() => seekBy(-10)} aria-label={label("Reculer de 10 secondes", "الرجوع عشر ثوانٍ", "Back 10 seconds")}><RotateCcw size={16} aria-hidden="true" /><span dir="ltr">10 s</span></button>
    <button type="button" onClick={() => seekBy(10)} aria-label={label("Avancer de 10 secondes", "التقدّم عشر ثوانٍ", "Forward 10 seconds")}><span dir="ltr">10 s</span><RotateCw size={16} aria-hidden="true" /></button>
    <label><span className="sr-only">{label("Vitesse de lecture", "سرعة التشغيل", "Playback speed")}</span>
      <select value={rate} onChange={e => setSpeed(Number(e.target.value))} dir="ltr">
        {rates.sort((a, b) => a - b).map(value => <option key={value} value={value}>{value}×</option>)}
      </select>
    </label>
    {toggleCaptions && <button type="button" aria-label={label("Sous-titres", "الترجمة", "Captions")} aria-pressed={captions} onClick={toggleCaptions}><Subtitles size={18} aria-hidden="true" /></button>}
  </div>;
}
