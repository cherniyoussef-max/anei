"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Search, Play, Download, Copy, Check, Subtitles } from "lucide-react";
import type { Locale } from "@/types";

import { formatLessonTime as formatSeconds } from "@/app/[locale]/(learner)/apprendre/[slug]/course-navigation";
import { useLessonTime } from "./LessonStageContext";

type Cue = {
  start: number;
  end: number;
  text: string;
};

interface LessonTranscriptViewerProps {
  cues: Cue[];
  currentTime?: number;
  onSeek?: (seconds: number) => void;
  locale: Locale;
  lessonTitle: string;
  language?: string;
  canSeek?: boolean;
}

export function LessonTranscriptViewer({
  cues,
  currentTime,
  onSeek,
  locale,
  lessonTitle,
  language,
  canSeek = true,
}: LessonTranscriptViewerProps) {
  const [search, setSearch] = useState("");
  const [copied, setCopied] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const activeCueRef = useRef<HTMLButtonElement>(null);
  const isAr = locale === "ar";

  const handleSeek = (seconds: number) => {
    if (onSeek) {
      onSeek(seconds);
    } else {
      window.dispatchEvent(new CustomEvent("anei:seek-video", { detail: { seconds } }));
    }
  };

  // Subscribe to cue changes, not every frame of playback.
  const activeIndex = useLessonTime(
    time => canSeek ? cues.findIndex(cue => time >= cue.start && time < cue.end) : -1,
    currentTime,
  );

  // Filtered cues based on user search
  const filteredCues = useMemo(() => {
    if (!search.trim()) return cues;
    const q = search.trim().toLowerCase();
    return cues.filter((c) => c.text.toLowerCase().includes(q));
  }, [cues, search]);

  // Scroll only the transcript, never the page.
  useEffect(() => {
    const list = containerRef.current;
    const cue = activeCueRef.current;
    if (search || !list || !cue || list.matches(":has(:focus-visible)")) return;
    const bounds = list.getBoundingClientRect();
    const row = cue.getBoundingClientRect();
    if (row.top < bounds.top) list.scrollTop -= bounds.top - row.top;
    else if (row.bottom > bounds.bottom) list.scrollTop += row.bottom - bounds.bottom;
  }, [activeIndex, search]);

  const handleCopy = async () => {
    const fullText = cues.map((c) => `[${formatSeconds(c.start)}] ${c.text}`).join("\n");
    try { await navigator.clipboard.writeText(fullText); } catch { return; }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    const fullText = `${lessonTitle}\n\n` + cues.map((c) => `[${formatSeconds(c.start)}] ${c.text}`).join("\n");
    const blob = new Blob([fullText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `transcription-${lessonTitle.toLowerCase().replace(/[^a-z0-9]+/gi, "-")}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!cues.length) {
    return (
      <div className="p-8 text-center text-slate-500 bg-slate-50 rounded-xl border border-slate-200">
        <Subtitles className="mx-auto h-8 w-8 text-slate-400 mb-2" />
        <p className="text-sm font-medium">
          {isAr ? "لا يوجد تفريغ نصي متاح لهذا الدرس حالياً." : "Aucune transcription disponible pour cette leçon."}
        </p>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-xl border border-slate-200 overflow-hidden flex flex-col max-h-[440px]">
      {/* Search & Actions Header */}
      <div className="p-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2.5">
        <div className="relative flex-1 min-w-[min(100%,12rem)]">
          <Search
            size={16}
            className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
          />
          <input
            type="search"
            aria-label={isAr ? "البحث في النص" : "Rechercher dans la transcription"}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={isAr ? "بحث في التفريغ النصي..." : "Rechercher dans la transcription..."}
            className="w-full h-11 ps-9 pe-3 text-base sm:text-sm bg-white border border-slate-200 rounded-lg text-slate-800 focus:outline-hidden focus:border-[var(--brand-primary)] focus:ring-1 focus:ring-[var(--brand-primary)]"
          />
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            className="h-11 min-w-11 justify-center px-2.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            title={isAr ? "نسخ النص" : "Copier"}
          >
            {copied ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
            <span>{copied ? (isAr ? "تم النسخ" : "Copié") : (isAr ? "نسخ" : "Copier")}</span>
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="h-11 min-w-11 justify-center px-2.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            aria-label={isAr ? "تحميل النص" : "Télécharger la transcription"}
          >
            <Download size={13} />
            <span className="hidden sm:inline">TXT</span>
          </button>
        </div>
      </div>

      {/* Synchronized Cues List */}
      <div
        ref={containerRef}
        className="min-h-0 flex-1 overflow-y-auto p-3 space-y-1 scrollbar-thin"
        lang={language}
        dir={language === "ar" ? "rtl" : "ltr"}
        role="region"
        aria-label={isAr ? "نص الدرس المتزامن" : "Transcription synchronisée"}
      >
        {filteredCues.map((cue, index) => {
          const isCurrent = canSeek && cue === cues[activeIndex];
          const line = (
            <>
              <span dir="ltr" className="inline-flex items-center gap-1 text-xs font-semibold tabular-nums">
                {canSeek && <Play size={12} aria-hidden="true" />}{formatSeconds(cue.start)}
              </span>
              <span className="min-w-0 text-sm leading-relaxed [overflow-wrap:anywhere]">{cue.text}</span>
            </>
          );
          const key = `${cue.start}-${cue.end}-${index}`;
          return canSeek ? (
            <button
              key={key}
              type="button"
              ref={isCurrent ? activeCueRef : undefined}
              onClick={() => handleSeek(cue.start)}
              aria-label={`${isAr ? "الانتقال إلى" : "Aller à"} ${formatSeconds(cue.start)} : ${cue.text}`}
              aria-current={isCurrent ? "time" : undefined}
              className="course-transcript-line"
            >
              {line}
            </button>
          ) : <div key={key} className="course-transcript-line">{line}</div>;
        })}

        {filteredCues.length === 0 && (
          <div role="status" className="py-12 text-center text-slate-600 text-sm">
            {isAr ? "لا توجد نتائج تطابق بحثك." : "Aucun résultat trouvé pour votre recherche."}
          </div>
        )}
      </div>
    </div>
  );
}
