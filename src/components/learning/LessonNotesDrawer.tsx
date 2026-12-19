"use client";

import { useState } from "react";
import { PenLine, Play, Trash2, Edit2, Download, Check, Plus, Clock } from "lucide-react";
import type { Locale } from "@/types";

import { formatLessonTime as formatSeconds } from "@/app/[locale]/(learner)/apprendre/[slug]/course-navigation";
import { useLessonTime } from "./LessonStageContext";

export type PersonalNote = {
  id: string;
  timestampSeconds: number;
  content: string;
  createdAt: string | Date;
  updatedAt: string | Date;
};

interface LessonNotesDrawerProps {
  lessonId: string;
  initialNotes: PersonalNote[];
  currentTime?: number;
  canSeek?: boolean;
  onSeek?: (seconds: number) => void;
  locale: Locale;
  lessonTitle: string;
}

export function LessonNotesDrawer({
  lessonId,
  initialNotes,
  currentTime,
  canSeek = true,
  onSeek,
  locale,
  lessonTitle,
}: LessonNotesDrawerProps) {
  const [notes, setNotes] = useState<PersonalNote[]>(initialNotes);
  const [newNoteContent, setNewNoteContent] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const isAr = locale === "ar";
  const time = useLessonTime(Math.floor, currentTime);
  const [draftTime, setDraftTime] = useState<number>();
  const [error, setError] = useState(false);
  const effectiveTime = canSeek ? draftTime ?? time : 0;

  const handleSeek = (seconds: number) => {
    if (onSeek) {
      onSeek(seconds);
    } else {
      window.dispatchEvent(new CustomEvent("anei:seek-video", { detail: { seconds } }));
    }
  };

  const handleSaveNote = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!newNoteContent.trim() || saving) return;

    setError(false);
    setSaving(true);
    const snapTime = Math.floor(effectiveTime);

    try {
      const res = await fetch("/api/learning/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lessonId,
          timestampSeconds: snapTime,
          content: newNoteContent.trim(),
        }),
      });

      if (!res.ok) throw new Error();
      const json = await res.json();
      setNotes((prev) =>
        [...prev, json.note].sort((a, b) => a.timestampSeconds - b.timestampSeconds)
      );
      setNewNoteContent("");
      setDraftTime(undefined);
      setSavedSuccess(true);
      setTimeout(() => setSavedSuccess(false), 2000);
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateNote = async (note: PersonalNote) => {
    const noteId = note.id;
    if (!editContent.trim() || saving) return;
    setError(false);
    setSaving(true);
    try {
      const res = await fetch("/api/learning/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: noteId,
          timestampSeconds: note.timestampSeconds,
          lessonId,
          content: editContent.trim(),
        }),
      });

      if (!res.ok) throw new Error();
      const json = await res.json();
      setNotes((prev) =>
        prev.map((n) => (n.id === noteId ? { ...n, content: json.note.content } : n))
      );
      setEditingId(null);
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    if (!confirm(isAr ? "هل أنت متأكد من حذف هذه الملاحظة؟" : "Supprimer cette note ?")) return;

    setSaving(true);
    setError(false);
    try {
      const res = await fetch("/api/learning/notes", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: noteId }),
      });

      if (!res.ok) throw new Error();
      setNotes((prev) => prev.filter((n) => n.id !== noteId));
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  };

  const handleExport = () => {
    const text =
      `# ${lessonTitle}\n\n` +
      notes
        .map(
          (n) =>
            `- ${canSeek ? `[${formatSeconds(n.timestampSeconds)}] ` : ""}${n.content} (${new Date(
              n.createdAt
            ).toLocaleDateString(locale)})`
        )
        .join("\n");

    const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `notes-${lessonTitle.toLowerCase().replace(/[^a-z0-9]+/gi, "-")}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      {/* Header with Export CTA */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2">
          <PenLine size={18} className="text-[var(--brand-primary)]" />
          <h2 className="text-sm font-bold text-[#0A192F]">
            {isAr ? "ملاحظاتي الشخصية" : "Mes notes personnelles"}
          </h2>
          <span className="text-xs bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full font-semibold">
            {notes.length}
          </span>
        </div>

        {notes.length > 0 && (
          <button
            type="button"
            onClick={handleExport}
            className="min-h-11 px-2.5 rounded-md border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Download size={13} />
            <span>{isAr ? "تصدير" : "Exporter"}</span>
          </button>
        )}
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-700">
          {isAr ? "تعذّر حفظ التغيير. حاول مرة أخرى." : "Impossible d’enregistrer la modification. Réessayez."}
        </p>
      )}
      <form onSubmit={handleSaveNote} className="space-y-2.5 bg-slate-50 p-3.5 rounded-xl border border-slate-200/80">
        {canSeek && <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
          <span className="inline-flex items-center gap-1 text-[var(--brand-primary)] font-semibold">
            <Clock size={13} />
            <span>
              {isAr ? "لقطة زمنية عند" : "Note liée au minutage"}{" "}
              <strong dir="ltr" className="font-mono">{formatSeconds(effectiveTime)}</strong>
            </span>
          </span>
        </div>}

        <textarea
          id="new-lesson-note-input"
          value={newNoteContent}
          aria-label={isAr ? "ملاحظة جديدة" : "Nouvelle note"}
          maxLength={10000}
          readOnly={saving}
          onChange={(e) => {
            const value = e.target.value;
            setDraftTime(value.trim() ? draftTime ?? time : undefined);
            setNewNoteContent(value);
          }}
          placeholder={
            isAr
              ? "اكتب فكرة، سؤالاً أو ملاحظة تطبيقية لصفك..."
              : "Notez une réflexion, une stratégie pour votre classe, une question..."
          }
          rows={2}
          className="w-full text-base sm:text-sm p-2.5 bg-white border border-slate-200 rounded-lg text-slate-800 focus:outline-hidden focus:border-[var(--brand-primary)] focus:ring-1 focus:ring-[var(--brand-primary)] resize-y"
        />

        <div className="flex flex-wrap items-center justify-end gap-2">
          {savedSuccess && (
            <span role="status" className="text-xs text-emerald-700 inline-flex items-center gap-1 font-medium">
              <Check size={14} />
              {isAr ? "تم الحفظ" : "Note enregistrée"}
            </span>
          )}
          <button
            type="submit"
            disabled={!newNoteContent.trim() || saving}
            className="min-h-11 px-3 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
          >
            <Plus size={14} />
            <span>{saving ? (isAr ? "جارٍ الحفظ..." : "Enregistrement...") : (isAr ? "حفظ الملاحظة" : "Ajouter la note")}</span>
          </button>
        </div>
      </form>

      {/* Notes List */}
      <div className="space-y-3">
        {notes.map((note) => (
          <div
            key={note.id}
            className="p-3 bg-white rounded-xl border border-slate-200/90 shadow-2xs hover:border-[#BFDBFE] transition-colors space-y-2 group"
          >
            <div className="flex items-center justify-between gap-2">
              {canSeek ? <button
                type="button"
                onClick={() => handleSeek(note.timestampSeconds)}
                className="font-mono min-h-11 text-xs px-2 py-0.5 rounded-md bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] hover:bg-[var(--brand-primary)] hover:text-white font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
                title={isAr ? "الانتقال إلى المقطع" : "Aller à ce passage"}
              >
                <Play size={10} className="fill-current" />
                <span dir="ltr">{formatSeconds(note.timestampSeconds)}</span>
              </button> : null}

              <div className="ms-auto flex items-center gap-1 group-hover:opacity-100 transition-opacity">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setEditingId(note.id);
                    setEditContent(note.content);
                  }}
                  className="inline-grid size-11 place-items-center hover:bg-slate-100 rounded text-slate-500 hover:text-slate-800 transition-colors"
                  aria-label={isAr ? "تعديل" : "Modifier"}
                >
                  <Edit2 size={13} />
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleDeleteNote(note.id)}
                  className="inline-grid size-11 place-items-center hover:bg-red-50 rounded text-slate-600 hover:text-red-700 transition-colors"
                  aria-label={isAr ? "حذف" : "Supprimer"}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>

            {editingId === note.id ? (
              <div className="space-y-2 pt-1">
                <textarea
                  aria-label={isAr ? "تعديل الملاحظة" : "Modifier la note"}
                  maxLength={10000}
                  readOnly={saving}
                  value={editContent}
                  onChange={(e) => setEditContent(e.target.value)}
                  className="w-full text-base sm:text-sm p-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-hidden"
                  rows={2}
                />
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                  disabled={saving}
                    onClick={() => setEditingId(null)}
                    className="min-h-11 px-2 text-xs text-slate-500 hover:bg-slate-100 rounded"
                  >
                    {isAr ? "إلغاء" : "Annuler"}
                  </button>
                  <button
                    type="button"
                  disabled={saving}
                    onClick={() => handleUpdateNote(note)}
                    className="min-h-11 px-2.5 text-xs bg-[var(--brand-primary)] text-white rounded font-medium"
                  >
                    {isAr ? "حفظ التعديل" : "Enregistrer"}
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
                {note.content}
              </p>
            )}
          </div>
        ))}

        {notes.length === 0 && (
          <div className="py-4 text-center text-slate-600 text-sm space-y-1">
            <p>{isAr ? "لا توجد ملاحظات لهذا الدرس بعد." : "Vous n’avez pas encore de note pour cette leçon."}</p>
            {canSeek && (
              <p className="text-xs text-slate-500">
                {isAr
                  ? "تُربط كل ملاحظة بلحظة الفيديو، اضغط عليها للعودة إليها."
                  : "Chaque note garde le moment de la vidéo : cliquez dessus pour y revenir."}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
