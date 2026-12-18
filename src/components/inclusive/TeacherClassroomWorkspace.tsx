"use client";

import React, { useState, useMemo, useCallback } from "react";
import JSZip from "jszip";
import {
  FileCheck2,
  FilePenLine,
  HelpCircle,
  Library,
  Palette,
  Volume2,
  Download,
  Plus,
  Trash2,
  Check,
  ChevronRight,
  Sparkles,
  RefreshCw,
  FolderArchive,
  Eye,
  AlertCircle,
  FileText,
} from "lucide-react";
import type { Locale } from "@/types";
import { DirectionalIcon } from "@/components/ui/Icon";
import { PageHeader } from "@/components/shell/PageHeader";
import { SegmentedFilter } from "@/components/spaces/SegmentedFilter";
import {
  DIFFICULTIES,
  ADAPTATIONS,
  COLOR_PALETTES,
  DifficultyKey,
  AdaptationKey,
  PalettePreset,
  computeRecommendedAdaptations,
  getDifficultyColor,
} from "@/lib/inclusive-taxonomy";

interface StudentData {
  id: string;
  displayName: string;
  difficulties: DifficultyKey[];
  adaptations: AdaptationKey[];
  personalNote: string;
  downloadStatus: string;
}

interface SpecialistTipData {
  id: string;
  authorName: string;
  difficultyKey: string;
  situationTitle: string;
  whatToDo: string;
  whatToAvoid: string;
}

export interface EvaluationQuestionData {
  full: string;
  simple: string;
  icon: string;
}

export interface EvaluationData {
  id?: string;
  title: string;
  durationMinutes: number;
  questions: EvaluationQuestionData[];
}

interface TeacherClassroomWorkspaceProps {
  locale: Locale;
  initialClassroom: {
    id: string;
    className: string;
    palettePreset: string;
    customColorsJson?: Record<string, string> | null;
  };
  initialStudents: StudentData[];
  initialTips: SpecialistTipData[];
  initialEvaluation?: EvaluationData | null;
}

const DEFAULT_SAMPLE_TEST = {
  title: "Évaluation de français : lecture et compréhension",
  durationMinutes: 45,
  questions: [
    {
      full: "Lis attentivement le texte, puis relève trois verbes conjugués au passé composé dans les deux premiers paragraphes.",
      simple: "Lis le texte. Trouve 3 verbes au passé composé.",
      icon: "1",
    },
    {
      full: "Explique avec tes propres mots pourquoi le personnage principal décide de quitter son village à l'aube.",
      simple: "Pourquoi le personnage quitte-t-il son village ? Écris 1 phrase simple.",
      icon: "2",
    },
    {
      full: "Recopie la phrase correcte parmi les propositions suivantes et justifie ton choix grammatical.",
      simple: "Choisis la phrase correcte. Entoure ton choix.",
      icon: "3",
    },
    {
      full: "Rédige un court paragraphe de cinq lignes décrivant ton lieu préféré en utilisant au moins deux adjectifs qualificatifs.",
      simple: "Décris ton lieu préféré. Écris 3 phrases courtes.",
      icon: "4",
    },
  ],
};

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function escapeXml(unsafe: string): string {
  return unsafe
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function generateDocxZip(student: StudentData, test: EvaluationData): JSZip {
  const a = student.adaptations;
  const isDysFont = a.includes("font");
  const isBigFont = a.includes("big");
  const isContrast = a.includes("contrast");
  const isSteps = a.includes("steps");
  const isSimple = a.includes("simple");
  const isTimeBonus = a.includes("time");
  const isOral = a.includes("oral");
  const isPauses = a.includes("pauses");

  const fontName = isDysFont ? "Verdana" : "Calibri";
  const fontSizeHalfPt = isBigFont ? 40 : 24; // 20pt vs 12pt

  const runXml = (text: string, bold = false, size = fontSizeHalfPt) => `
    <w:r>
      <w:rPr>
        <w:rFonts w:ascii="${fontName}" w:hAnsi="${fontName}" w:cs="${fontName}"/>
        ${bold ? "<w:b/>" : ""}
        ${isContrast ? '<w:color w:val="FFFF00"/>' : ""}
        ${isDysFont ? '<w:spacing w:val="12"/>' : ""}
        <w:sz w:val="${size}"/>
      </w:rPr>
      <w:t xml:space="preserve">${escapeXml(text)}</w:t>
    </w:r>
  `;

  const paragraphXml = (content: string, pageBreak = false) => `
    <w:p>
      <w:pPr>
        ${pageBreak ? "<w:pageBreakBefore/>" : ""}
        ${isContrast ? '<w:shd w:val="clear" w:color="auto" w:fill="000000"/>' : ""}
        <w:spacing w:after="180" w:line="${isDysFont ? 420 : 300}" w:lineRule="auto"/>
      </w:pPr>
      ${content}
    </w:p>
  `;

  let body = "";
  // Header
  body += paragraphXml(runXml(test.title, true, fontSizeHalfPt + 8));
  body += paragraphXml(runXml(`Élève : ${student.displayName}    |    Date : ____ / ____ / ______`, false, fontSizeHalfPt - 2));

  if (test.durationMinutes) {
    const finalDur = isTimeBonus ? Math.round(test.durationMinutes * 1.33) : test.durationMinutes;
    const durText = `Durée allouée : ${finalDur} minutes ${isTimeBonus ? "(temps majoré tiers-temps)" : ""}${
      isPauses ? " · pauses courtes autorisées" : ""
    }`;
    body += paragraphXml(runXml(durText, false, fontSizeHalfPt - 2));
  }

  if (a.length > 0) {
    const amDesc = a.map((k) => ADAPTATIONS[k]?.labelFr || k).join(", ");
    body += paragraphXml(runXml(`Aménagements inclus : ${amDesc}`, false, fontSizeHalfPt - 4));
  }

  // Questions
  test.questions.forEach((q, idx) => {
    const prefix = isSteps ? `Étape ${idx + 1} sur ${test.questions.length} : ` : `${idx + 1}. `;
    const qText = isSimple ? q.simple : q.full;
    const qContent = runXml(prefix, true) + runXml(qText, false);
    body += paragraphXml(qContent, isSteps && idx > 0);

    if (isOral) {
      body += paragraphXml(runXml("[ Consigne adaptée : Réponse orale ou dictée vocale autorisée ]", false, fontSizeHalfPt - 4));
    }

    // Answer lines
    for (let line = 0; line < 3; line++) {
      body += paragraphXml(runXml("____________________________________________________________________"));
    }
  });

  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
  );
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
  );
  zip.file(
    "word/document.xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      body +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>'
  );
  return zip;
}

export function TeacherClassroomWorkspace({
  locale,
  initialClassroom,
  initialStudents,
  initialTips,
  initialEvaluation,
}: TeacherClassroomWorkspaceProps) {
  const ar = locale === "ar";
  const [activeTab, setActiveTab] = useState<"class" | "test" | "gen" | "faq" | "res" | "col">("class");
  const [students, setStudents] = useState<StudentData[]>(initialStudents);
  const [currentStudentIndex, setCurrentStudentIndex] = useState<number>(0);
  const [filterDifficulty, setFilterDifficulty] = useState<DifficultyKey | null>(null);
  const [customColors, setCustomColors] = useState<Record<string, string>>(
    initialClassroom.customColorsJson || {}
  );
  const [palettePreset, setPalettePreset] = useState<PalettePreset>(
    (initialClassroom.palettePreset as PalettePreset) || "Classique"
  );
  const [tips] = useState<SpecialistTipData[]>(initialTips);
  const [evaluation, _setEvaluation] = useState<EvaluationData>(
    initialEvaluation || {
      title: DEFAULT_SAMPLE_TEST.title,
      durationMinutes: DEFAULT_SAMPLE_TEST.durationMinutes,
      questions: DEFAULT_SAMPLE_TEST.questions,
    }
  );

  // Test Adapter state
  const [testStep, setTestStep] = useState<number>(0);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [feedbackMessage, setFeedbackMessage] = useState<string>("");

  // Text Generator state
  const [genInput, setGenInput] = useState<string>(
    "Le renard roux s'est faufilé discrètement à travers le sous-bois automnal. Il a observé la clairière silencieuse avec une immense attention avant de s'élancer vers la colline."
  );

  // New Student state
  const [newStudentName, setNewStudentName] = useState<string>("");
  const [savingNote, setSavingNote] = useState<boolean>(false);

  const currentStudent = students[currentStudentIndex] || students[0];

  const getColor = useCallback(
    (key: DifficultyKey) => {
      return getDifficultyColor(key, palettePreset, customColors);
    },
    [palettePreset, customColors]
  );

  // Filtered students
  const visibleStudents = useMemo(() => {
    if (!filterDifficulty) return students;
    return students.filter((s) => s.difficulties.includes(filterDifficulty));
  }, [students, filterDifficulty]);

  // Difficulty counters
  const diffCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    Object.keys(DIFFICULTIES).forEach((k) => {
      counts[k] = students.filter((s) => s.difficulties.includes(k as DifficultyKey)).length;
    });
    return counts;
  }, [students]);

  // Student toggle difficulty
  const toggleStudentDifficulty = async (diffKey: DifficultyKey) => {
    if (!currentStudent) return;
    const exists = currentStudent.difficulties.includes(diffKey);
    const updatedDiffs = exists
      ? currentStudent.difficulties.filter((d) => d !== diffKey)
      : [...currentStudent.difficulties, diffKey];

    const updatedAdaptations = computeRecommendedAdaptations(updatedDiffs);

    const updated = {
      ...currentStudent,
      difficulties: updatedDiffs,
      adaptations: updatedAdaptations,
    };

    const nextStudents = [...students];
    nextStudents[currentStudentIndex] = updated;
    setStudents(nextStudents);

    // Persist to server
    try {
      await fetch("/api/teacher/classroom/student", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: currentStudent.id,
          displayName: currentStudent.displayName,
          difficulties: updatedDiffs,
          adaptations: updatedAdaptations,
          personalNote: currentStudent.personalNote,
          downloadStatus: currentStudent.downloadStatus,
        }),
      });
    } catch (e) {
      console.error("Failed to persist student difficulty update:", e);
    }
  };

  // Student toggle adaptation manually
  const toggleStudentAdaptation = async (adKey: AdaptationKey) => {
    if (!currentStudent) return;
    const exists = currentStudent.adaptations.includes(adKey);
    const updatedAdaptations = exists
      ? currentStudent.adaptations.filter((a) => a !== adKey)
      : [...currentStudent.adaptations, adKey];

    const updated = {
      ...currentStudent,
      adaptations: updatedAdaptations,
    };

    const nextStudents = [...students];
    nextStudents[currentStudentIndex] = updated;
    setStudents(nextStudents);

    try {
      await fetch("/api/teacher/classroom/student", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: currentStudent.id,
          displayName: currentStudent.displayName,
          difficulties: currentStudent.difficulties,
          adaptations: updatedAdaptations,
          personalNote: currentStudent.personalNote,
          downloadStatus: currentStudent.downloadStatus,
        }),
      });
    } catch (e) {
      console.error("Failed to persist student adaptation update:", e);
    }
  };

  // Add new student
  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newStudentName.trim();
    if (!name) return;

    try {
      const res = await fetch("/api/teacher/classroom/student", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: name,
          difficulties: [],
          adaptations: [],
          personalNote: "",
          downloadStatus: "A_TELECHARGER",
        }),
      });
      const data = await res.json();
      if (data.ok && data.student) {
        setStudents([...students, data.student]);
        setCurrentStudentIndex(students.length);
        setNewStudentName("");
      }
    } catch (err) {
      console.error("Error creating student:", err);
    }
  };

  // Delete student
  const handleDeleteStudent = async (studentId: string) => {
    if (!window.confirm(ar ? "هل أنت متأكد من حذف هذا التلميذ؟" : "Supprimer cet élève de la classe ?")) return;
    try {
      await fetch("/api/teacher/classroom/student", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: studentId }),
      });
      const next = students.filter((s) => s.id !== studentId);
      setStudents(next);
      if (currentStudentIndex >= next.length) {
        setCurrentStudentIndex(Math.max(0, next.length - 1));
      }
    } catch (err) {
      console.error("Error deleting student:", err);
    }
  };

  // Save personal note
  const handleSaveNote = async (newNote: string) => {
    if (!currentStudent) return;
    const next = [...students];
    next[currentStudentIndex] = { ...currentStudent, personalNote: newNote };
    setStudents(next);

    setSavingNote(true);
    try {
      await fetch("/api/teacher/classroom/student", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: currentStudent.id,
          displayName: currentStudent.displayName,
          difficulties: currentStudent.difficulties,
          adaptations: currentStudent.adaptations,
          personalNote: newNote,
          downloadStatus: currentStudent.downloadStatus,
        }),
      });
    } catch (e) {
      console.error("Failed to save note:", e);
    } finally {
      setTimeout(() => setSavingNote(false), 500);
    }
  };

  // Append tip to student note
  const handleAppendTipToNote = async (text: string) => {
    if (!currentStudent) return;
    const addition = currentStudent.personalNote
      ? `${currentStudent.personalNote}\n• ${text}`
      : `• ${text}`;
    await handleSaveNote(addition);
    setFeedbackMessage(ar ? "تمت الإضافة إلى بطاقة التلميذ بنجاح!" : "Conseil ajouté à la fiche de l'élève.");
    setTimeout(() => setFeedbackMessage(""), 3000);
  };

  // Download single docx
  const handleDownloadDocx = async (student: StudentData) => {
    setIsExporting(true);
    try {
      const zip = generateDocxZip(student, evaluation);
      const blob = await zip.generateAsync({
        type: "blob",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        compression: "DEFLATE",
      });
      const cleanName = student.displayName.replace(/[^a-zA-Z0-9_\u0600-\u06FF]/g, "_");
      downloadBlob(blob, `Evaluation_adaptee_${cleanName}.docx`);

      // Mark as downloaded in local state and persist to PostgreSQL
      const next = students.map((s) => (s.id === student.id ? { ...s, downloadStatus: "TELECHARGE" } : s));
      setStudents(next);
      void fetch("/api/teacher/classroom/student/download-status", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId: student.id, downloadStatus: "TELECHARGE" }),
      }).catch((err) => console.error("Failed to persist download status:", err));

      setFeedbackMessage(ar ? `تم تنزيل مستند ${student.displayName}` : `Document généré pour ${student.displayName}.`);
    } catch (err) {
      console.error("Docx generation failed:", err);
      setFeedbackMessage(ar ? "حدث خطأ أثناء التنزيل" : "Erreur lors de la génération du document.");
    } finally {
      setIsExporting(false);
      setTimeout(() => setFeedbackMessage(""), 3500);
    }
  };

  // Download all as ZIP
  const handleDownloadAllZip = async () => {
    setIsExporting(true);
    try {
      const masterZip = new JSZip();
      for (const st of students) {
        const studentZip = generateDocxZip(st, evaluation);
        const stBlob = await studentZip.generateAsync({
          type: "uint8array",
          compression: "DEFLATE",
        });
        const cleanName = st.displayName.replace(/[^a-zA-Z0-9_\u0600-\u06FF]/g, "_");
        masterZip.file(`Evaluation_${cleanName}.docx`, stBlob);
      }
      const finalZipBlob = await masterZip.generateAsync({ type: "blob" });
      downloadBlob(finalZipBlob, "Evaluations_adaptees_classe_complete.zip");

      const next = students.map((s) => ({ ...s, downloadStatus: "TELECHARGE" }));
      setStudents(next);
      void fetch("/api/teacher/classroom/student/download-status", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ all: true, downloadStatus: "TELECHARGE" }),
      }).catch((err) => console.error("Failed to persist batch download status:", err));

      setFeedbackMessage(ar ? "تم تنزيل أرشيف القسم بالكامل (ZIP)" : `Les ${students.length} documents ont été téléchargés.`);
    } catch (err) {
      console.error("Zip export error:", err);
      setFeedbackMessage(ar ? "خطأ في تصدير الأرشيف" : "Erreur lors de l'export de l'archive.");
    } finally {
      setIsExporting(false);
      setTimeout(() => setFeedbackMessage(""), 4000);
    }
  };

  // Speech synthesis TTS
  const handleSpeakText = (text: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      alert(ar ? "القراءة الصوتية غير مدعومة في هذا المتصفح" : "La lecture vocale n'est pas supportée sur ce navigateur.");
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = ar ? "ar-XA" : "fr-FR";
    utterance.rate = 0.95;
    window.speechSynthesis.speak(utterance);
  };

  // Color change
  const handleColorChange = async (diffKey: DifficultyKey, colorHex: string) => {
    const nextCustom = { ...customColors, [diffKey]: colorHex };
    setCustomColors(nextCustom);
    setPalettePreset("Personnalisée");

    try {
      await fetch("/api/teacher/classroom", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          palettePreset: "Personnalisée",
          customColorsJson: nextCustom,
        }),
      });
    } catch (e) {
      console.error("Failed to persist custom color:", e);
    }
  };

  const handlePaletteSelect = async (preset: PalettePreset) => {
    setPalettePreset(preset);
    try {
      await fetch("/api/teacher/classroom", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          palettePreset: preset,
        }),
      });
    } catch (e) {
      console.error("Failed to persist palette preset:", e);
    }
  };

  const getAdaptationLabel = (rawKey: string): string => {
    const legacyAliases: Record<string, AdaptationKey> = {
      police_dys: "font",
      consignes_courtes: "simple",
      gros_caracteres: "big",
      temps_majore: "time",
      lecture_vocale: "tts",
      reponse_orale: "oral",
      consignes_ecrites: "written",
      contraste_eleve: "contrast",
    };
    const key = (legacyAliases[rawKey] ?? rawKey) as AdaptationKey;
    const def = ADAPTATIONS[key];
    if (!def) return rawKey.replace(/_/g, " ");
    return ar ? def.labelAr : def.labelFr;
  };

  return (
    <div className="space-y-6" dir={ar ? "rtl" : "ltr"}>
      <PageHeader
        locale={locale}
        eyebrow={ar ? "فضاء المكوّن · القسم الدامج" : "Espace formateur · Classe inclusive"}
        title={ar ? "قسمي الدامج" : "Ma classe inclusive"}
        description={
          ar
            ? "إدارة تكييفات الاختبارات، بطاقات المتابعة الفردية، وتوليد نصوص مهيّأة للطباعة."
            : "Gestion personnalisée des adaptations pédagogiques, générateur d'évaluations adaptées et guides réflexes."
        }
        secondaryAction={
          students.length > 0 ? (
            <div className="w-full sm:w-auto flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2.5 bg-[#F6F8FB] px-3 py-2 rounded-[10px] border border-[#DFE5EE] min-w-0">
              <label htmlFor="teacher-active-student" className="text-xs font-semibold text-[#475569] shrink-0">
                {ar ? "التلميذ المحدد:" : "Élève actif :"}
              </label>
              <select
                id="teacher-active-student"
                value={currentStudentIndex}
                onChange={(e) => setCurrentStudentIndex(Number(e.target.value))}
                className="min-h-[44px] w-full sm:w-auto min-w-0 text-sm font-semibold text-[#0B172A] bg-white border border-[#C9D2DF] rounded-[8px] px-3 py-2 focus:outline-none focus:border-[#2559D6] focus:ring-2 focus:ring-[#2559D6]/15"
              >
                {students.map((st, idx) => (
                  <option key={st.id} value={idx}>
                    {st.displayName} {st.difficulties.length > 0 ? `(${st.difficulties.map((d) => (ar ? DIFFICULTIES[d]?.labelAr : DIFFICULTIES[d]?.labelFr) || d).join(", ")})` : ""}
                  </option>
                ))}
              </select>
            </div>
          ) : undefined
        }
      />

      <SegmentedFilter
        items={[
          { key: "class", label: ar ? "قسمي الدامج" : "Ma classe inclusive" },
          { key: "test", label: ar ? "تكييف اختبار" : "Adapter un test" },
          { key: "gen", label: ar ? "مولّد التكييفات" : "Générateur d'adaptations" },
          { key: "faq", label: ar ? "ماذا أفعل في القسم" : "Que faire en classe" },
          { key: "res", label: ar ? "الموارد المكيفة" : "Ressources adaptées" },
          { key: "col", label: ar ? "الألوان والترميز" : "Palette & Couleurs" },
        ]}
        activeKey={activeTab}
        onSelect={(k) => setActiveTab(k as typeof activeTab)}
        ariaLabel={ar ? "أقسام الفصل الدامج" : "Navigation de la classe inclusive"}
        mobileMode="select"
      />

      {/* Feedback Toast */}
      {feedbackMessage && (
        <div
          role="status"
          className="bg-[#ECFDF5] border border-[#A7F3D0] text-[#14765A] text-xs px-4 py-2.5 rounded-[10px] flex items-center justify-between"
        >
          <span className="flex items-center gap-2 font-medium">
            <Check className="w-4 h-4 text-[#14765A] stroke-[2]" aria-hidden="true" />
            {feedbackMessage}
          </span>
        </div>
      )}

      {/* =========================================================================
          TAB 1: MA CLASSE INCLUSIVE
      ========================================================================= */}
      {activeTab === "class" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: List of Students & Filter */}
          <div className="lg:col-span-5 space-y-4 min-w-0">
            <div className="bg-white border border-[#DFE5EE] rounded-[12px] p-4 space-y-3">
              <div className="text-xs font-semibold text-[#68758A]">
                {ar ? "تصفية حسب الصعوبة" : "Filtrer par difficulté"}
              </div>
              <SegmentedFilter
                items={[
                  { key: "__all__", label: ar ? "الكل" : "Tous", count: students.length },
                  ...(Object.keys(DIFFICULTIES) as DifficultyKey[]).map((k) => ({
                    key: k,
                    label: ar ? DIFFICULTIES[k].labelAr : DIFFICULTIES[k].labelFr,
                    count: diffCounts[k] || 0,
                    dotColor: getColor(k),
                  })),
                ]}
                activeKey={filterDifficulty ?? "__all__"}
                onSelect={(k) => setFilterDifficulty(k === "__all__" ? null : (k as DifficultyKey))}
                ariaLabel={ar ? "تصفية حسب الصعوبة" : "Filtrer par difficulté"}
                mobileMode="scroll"
              />
            </div>

            {/* Students List */}
            <div className="bg-white border border-[#DFE5EE] rounded-[12px] p-4 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-[#68758A] mb-2">
                <span>
                  {ar ? "قائمة التلاميذ" : "Élèves de la classe"} (<span dir="ltr" className="tabular-nums">{visibleStudents.length}</span>)
                </span>
              </div>

              <div className="space-y-2 max-h-[460px] overflow-y-auto pe-1">
                {visibleStudents.map((st) => {
                  const originalIndex = students.findIndex((s) => s.id === st.id);
                  const isCurrent = originalIndex === currentStudentIndex;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setCurrentStudentIndex(originalIndex)}
                      className={`w-full min-h-[56px] text-start p-3 rounded-[10px] border transition-colors flex items-center justify-between ${
                        isCurrent
                          ? "bg-[#EEF4FF] border-[#2559D6]"
                          : "bg-[#F6F8FB] border-[#DFE5EE] hover:bg-white"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-[#0B172A] truncate">{st.displayName}</div>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {st.difficulties.length > 0 ? (
                            st.difficulties.map((dk) => (
                              <span
                                key={dk}
                                style={{
                                  backgroundColor: `${getColor(dk)}18`,
                                  color: getColor(dk),
                                }}
                                className="text-[11px] font-semibold px-1.5 py-0.5 rounded-md"
                              >
                                {ar ? DIFFICULTIES[dk]?.labelAr || dk : DIFFICULTIES[dk]?.labelFr || dk}
                              </span>
                            ))
                          ) : (
                            <span className="text-[11px] text-[#68758A]">
                              {ar ? "بدون صعوبة مسجلة" : "Aucune difficulté"}
                            </span>
                          )}
                        </div>
                      </div>
                      <DirectionalIcon icon={ChevronRight} className="w-4 h-4 text-[#68758A] shrink-0" />
                    </button>
                  );
                })}
              </div>

              {/* Add Student Form */}
              <form onSubmit={handleAddStudent} className="pt-3 border-t border-[#DFE5EE] flex items-center gap-2">
                <input
                  type="text"
                  value={newStudentName}
                  onChange={(e) => setNewStudentName(e.target.value)}
                  aria-label={ar ? "اسم تلميذ جديد" : "Nom d'un nouvel élève"}
                  placeholder={ar ? "اسم تلميذ جديد..." : "Nom d'un nouvel élève..."}
                  className="min-h-[44px] text-sm flex-1 min-w-0 bg-white border border-[#C9D2DF] rounded-[8px] px-3 py-2 text-[#0B172A] placeholder:text-[#68758A] focus:outline-none focus:border-[#2559D6] focus:ring-2 focus:ring-[#2559D6]/15"
                />
                <button
                  type="submit"
                  disabled={!newStudentName.trim()}
                  className="min-h-[44px] bg-[#2559D6] hover:bg-[#1745B8] active:scale-[0.97] disabled:opacity-50 text-white text-xs font-semibold px-3.5 py-2 rounded-[8px] flex items-center gap-1 transition-all shrink-0"
                >
                  <Plus className="w-4 h-4 stroke-[2]" aria-hidden="true" />
                  <span>{ar ? "إضافة" : "Ajouter"}</span>
                </button>
              </form>
            </div>
          </div>

          {/* Right Column: Fiche of Selected Student */}
          <div className="lg:col-span-7 min-w-0">
            {currentStudent ? (
              <div className="bg-white border border-[#DFE5EE] rounded-[12px] p-5 space-y-5">
                <div className="flex items-center justify-between border-b border-[#DFE5EE] pb-4 gap-3">
                  <div className="min-w-0">
                    <h2 className="text-lg font-bold text-[#0B172A] flex flex-wrap items-center gap-2">
                      <span>{ar ? `بطاقة المتابعة : ${currentStudent.displayName}` : `Fiche de ${currentStudent.displayName}`}</span>
                      {currentStudent.downloadStatus === "TELECHARGE" && (
                        <span className="text-[11px] bg-[#ECFDF5] text-[#14765A] font-semibold px-2.5 py-0.5 rounded-full">
                          {ar ? "تم التنزيل" : "Téléchargé"}
                        </span>
                      )}
                    </h2>
                    <p className="text-xs text-[#68758A] mt-0.5">
                      {ar
                        ? "حدد الصعوبات لتفعيل التكييفات التلقائية والتوصيات البيداغوجية."
                        : "Cliquez sur une difficulté pour activer ou désactiver les adaptations automatiques."}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteStudent(currentStudent.id)}
                    aria-label={ar ? "حذف التلميذ" : "Supprimer l'élève"}
                    title={ar ? "حذف التلميذ" : "Supprimer l'élève"}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-[#68758A] hover:text-[#B91C1C] rounded-[8px] hover:bg-[#FEF2F2] transition-colors shrink-0"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>

                {/* Difficulties Chips Toggle */}
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[#68758A]">
                    {ar ? "الصعوبات المشخصة (انقر للتعديل)" : "Difficultés déclarées (cliquez pour ajouter / retirer)"}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {(Object.keys(DIFFICULTIES) as DifficultyKey[]).map((dk) => {
                      const active = currentStudent.difficulties.includes(dk);
                      const color = getColor(dk);
                      return (
                        <button
                          key={dk}
                          type="button"
                          onClick={() => toggleStudentDifficulty(dk)}
                          style={{
                            borderColor: active ? color : "#C9D2DF",
                            backgroundColor: active ? `${color}15` : "#ffffff",
                            color: active ? color : "#475569",
                          }}
                          className={`min-h-[44px] text-xs px-3 py-2 rounded-[8px] border font-semibold transition-all active:scale-[0.97] flex items-center gap-1.5 ${
                            active ? "ring-1" : "hover:border-[#94A3B8]"
                          }`}
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: active ? color : "#94A3B8" }}
                          />
                          <span>{ar ? DIFFICULTIES[dk].labelAr : DIFFICULTIES[dk].labelFr}</span>
                          {active && <Check className="w-3.5 h-3.5 stroke-[2.5]" aria-hidden="true" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Active Adaptations Tags */}
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[#68758A] flex items-center justify-between">
                    <span>{ar ? "التكييفات المفعلة تلقائياً" : "Aménagements prévus"}</span>
                    <span className="text-xs text-[#68758A] font-normal tabular-nums" dir="ltr">
                      {currentStudent.adaptations.length} {ar ? "تكييف نشط" : "adaptation(s)"}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {currentStudent.adaptations.length > 0 ? (
                      currentStudent.adaptations.map((ak) => (
                        <span
                          key={ak}
                          className="text-xs font-medium bg-[#F6F8FB] border border-[#DFE5EE] text-[#0B172A] px-2.5 py-1 rounded-[8px] flex items-center gap-1.5"
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-[#2559D6]" />
                          <span>{getAdaptationLabel(ak)}</span>
                        </span>
                      ))
                    ) : (
                      <span className="text-xs text-[#68758A]">
                        {ar ? "لا يوجد أي تكييف مخصص حالياً" : "Aucun aménagement prévu"}
                      </span>
                    )}
                  </div>
                </div>

                {/* Personal Teacher Note */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                      {ar ? "ملاحظات وتوجيهات خاصة بالتلميذ" : "Note personnelle de l'enseignant"}
                    </span>
                    {savingNote && (
                      <span className="text-[11px] text-[var(--brand-primary)] flex items-center gap-1">
                        <RefreshCw className="w-3 h-3 animate-spin" />
                        {ar ? "جارٍ الحفظ..." : "Enregistrement..."}
                      </span>
                    )}
                  </div>
                  <textarea
                    rows={3}
                    value={currentStudent.personalNote}
                    onChange={(e) => handleSaveNote(e.target.value)}
                    placeholder={
                      ar
                        ? "مثال : يركز بشكل أفضل عند قراءة التعليمات بصوت مسموع..."
                        : "Ex. : ça marche mieux quand je lis la consigne à voix haute..."
                    }
                    className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl p-3 text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-[var(--brand-primary)]"
                  />
                </div>

                {/* Quick Action Shortcuts */}
                <div className="pt-2 border-t border-slate-200/80 space-y-2">
                  <div className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                    {ar ? "إجراء سريع لهذا التلميذ" : "Commencer une action pour cet élève"}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <button
                      type="button"
                      onClick={() => setActiveTab("test")}
                      className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-[var(--brand-primary)]/5 hover:border-[var(--brand-primary)] text-start transition-all"
                    >
                      <FileCheck2 className="w-4 h-4 text-[var(--brand-primary)] mb-1 stroke-[1.8]" />
                      <div className="text-xs font-bold text-slate-800">{ar ? "تكييف اختبار" : "Adapter un test"}</div>
                      <div className="text-[10px] text-slate-500">{ar ? "توليد Word" : "Générer .docx"}</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("gen")}
                      className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-[var(--brand-primary)]/5 hover:border-[var(--brand-primary)] text-start transition-all"
                    >
                      <FilePenLine className="w-4 h-4 text-emerald-600 mb-1 stroke-[1.8]" />
                      <div className="text-xs font-bold text-slate-800">{ar ? "تكييف نص" : "Adapter un texte"}</div>
                      <div className="text-[10px] text-slate-500">{ar ? "تبسيط فوري" : "FALC / Police"}</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("faq")}
                      className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-[var(--brand-primary)]/5 hover:border-[var(--brand-primary)] text-start transition-all"
                    >
                      <HelpCircle className="w-4 h-4 text-amber-600 mb-1 stroke-[1.8]" />
                      <div className="text-xs font-bold text-slate-800">{ar ? "ماذا أفعل" : "Que faire en classe"}</div>
                      <div className="text-[10px] text-slate-500">{ar ? "توصيات ومواقف" : "Guides réflexes"}</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("res")}
                      className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-[var(--brand-primary)]/5 hover:border-[var(--brand-primary)] text-start transition-all"
                    >
                      <Library className="w-4 h-4 text-purple-600 mb-1 stroke-[1.8]" />
                      <div className="text-xs font-bold text-slate-800">{ar ? "موارد داعمة" : "Ressources"}</div>
                      <div className="text-[10px] text-slate-500">{ar ? "بطاقات وتمارين" : "Fiches & outils"}</div>
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center text-slate-400">
                {ar ? "الرجاء اختيار أو إضافة تلميذ" : "Sélectionnez un élève pour afficher sa fiche."}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =========================================================================
          TAB 2: ADAPTER UN TEST (WIZARD: IMPORTER -> ADAPTER -> TÉLÉCHARGER)
      ========================================================================= */}
      {activeTab === "test" && (
        <div className="space-y-6">
          {/* Stepper Header */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex items-center justify-between">
            <div className="flex items-center gap-2 sm:gap-4">
              {[
                { step: 0, fr: "1. Importer le test", ar: "1. استيراد الاختبار" },
                { step: 1, fr: "2. Prévisualiser & Adapter", ar: "2. المعاينة والتكييف" },
                { step: 2, fr: "3. Télécharger les documents", ar: "3. تنزيل الوثائق" },
              ].map((s) => (
                <button
                  key={s.step}
                  type="button"
                  onClick={() => setTestStep(s.step)}
                  className={`text-xs font-bold px-3 py-1.5 rounded-xl transition-colors ${
                    testStep === s.step
                      ? "bg-[var(--brand-primary)] text-white"
                      : testStep > s.step
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : "bg-slate-100 text-slate-500"
                  }`}
                >
                  {ar ? s.ar : s.fr}
                </button>
              ))}
            </div>

            <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500">
              <span className="font-semibold text-slate-800">{evaluation.title}</span>
              <span>· {evaluation.questions.length} questions · {evaluation.durationMinutes} min</span>
            </div>
          </div>

          {/* Step 0: Importer */}
          {testStep === 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-4 shadow-xs">
              <div className="w-14 h-14 rounded-2xl bg-[var(--brand-primary)]/10 text-[var(--brand-primary)] mx-auto flex items-center justify-center">
                <FileText className="w-7 h-7 stroke-[1.8]" />
              </div>
              <div>
                <h3 className="text-base font-bold text-[#0A192F]">
                  {ar ? "اختبار نموذجي محمل جاهز للتكييف" : "Évaluation prête pour adaptation"}
                </h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto mt-1">
                  {ar
                    ? "تم استيراد اختبار اللغة الفرنسية من قاعدة البيانات. يمكنك معاينة التكييفات لكل تلميذ أو تصدير النسخ."
                    : "L'évaluation est chargée depuis PostgreSQL pour l'ensemble des élèves de la classe."}
                </p>
              </div>

              <div className="p-4 bg-slate-50 border border-slate-200/90 rounded-xl max-w-lg mx-auto text-start space-y-2">
                <div className="text-xs font-bold text-slate-700">{evaluation.title}</div>
                <div className="text-xs text-slate-600 space-y-1">
                  {evaluation.questions.map((q, i) => (
                    <div key={i} className="flex items-start gap-2 text-[11.5px]">
                      <span className="font-mono text-slate-400">{i + 1}.</span>
                      <span className="truncate">{q.full}</span>
                    </div>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setTestStep(1)}
                className="bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs font-semibold px-5 py-2.5 rounded-xl inline-flex items-center gap-2 shadow-xs transition-colors"
              >
                <span>{ar ? "الانتقال إلى المعاينة والتكييف" : "Passer à l'étape 2 : Adapter"}</span>
                <DirectionalIcon icon={ChevronRight} className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Step 1: Prévisualiser & Adapter */}
          {testStep === 1 && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left Controls: Select Student & Toggle Adaptations */}
              <div className="lg:col-span-5 space-y-4">
                <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
                  <div className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                    {ar ? "تكييف الوثيقة للتلميذ :" : "Adapter spécifiquement pour :"}
                  </div>
                  <div className="space-y-1.5 max-h-[220px] overflow-y-auto">
                    {students.map((st, idx) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setCurrentStudentIndex(idx)}
                        className={`w-full text-start p-2.5 rounded-xl border text-xs font-semibold flex items-center justify-between transition-all ${
                          idx === currentStudentIndex
                            ? "bg-[var(--brand-primary)] text-white border-[var(--brand-primary)]"
                            : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                        }`}
                      >
                        <span>{st.displayName}</span>
                        <span className="text-[10px] opacity-80">
                          {st.difficulties.length > 0 ? st.difficulties.join(", ") : "Standard"}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Aménagements Toggles */}
                <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
                  <div className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                    {ar ? "خيارات التكييف النشطة (انقر للتعديل)" : "Aménagements appliqués en direct"}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(Object.keys(ADAPTATIONS) as AdaptationKey[]).map((ak) => {
                      const active = currentStudent?.adaptations.includes(ak);
                      return (
                        <button
                          key={ak}
                          type="button"
                          onClick={() => toggleStudentAdaptation(ak)}
                          className={`min-h-[44px] text-xs px-3 py-2 rounded-[8px] border font-medium transition-all active:scale-[0.97] motion-reduce:transition-none flex items-center gap-1.5 ${
                            active
                              ? "bg-[#0B172A] text-white border-[#0B172A]"
                              : "bg-white text-[#475569] border-[#DFE5EE] hover:bg-[#F6F8FB]"
                          }`}
                        >
                          <Check className={`w-3 h-3 ${active ? "opacity-100" : "opacity-0"}`} />
                          <span>{ar ? ADAPTATIONS[ak].labelAr : ADAPTATIONS[ak].labelFr}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadDocx(currentStudent)}
                    disabled={isExporting}
                    className="flex-1 min-h-[44px] bg-[#2559D6] hover:bg-[#1745B8] text-white text-xs font-semibold py-2.5 px-4 rounded-[8px] flex items-center justify-center gap-2 transition-all active:scale-[0.97] motion-reduce:transition-none"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{ar ? "تنزيل Word (.docx)" : "Télécharger son Word (.docx)"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTestStep(2)}
                    className="min-h-[44px] bg-[#0B172A] hover:bg-[#1e293b] text-white text-xs font-semibold py-2.5 px-4 rounded-[8px] flex items-center gap-1.5 transition-all active:scale-[0.97] motion-reduce:transition-none"
                  >
                    <span>{ar ? "التالي" : "Suivant"}</span>
                    <DirectionalIcon icon={ChevronRight} className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Right Live Document Preview */}
              <div className="lg:col-span-7">
                <div className="bg-white border border-[#DFE5EE] rounded-[12px] p-5 sm:p-6 shadow-xs space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DFE5EE] pb-3">
                    <span className="text-xs font-bold text-[#68758A] uppercase tracking-wider flex items-center gap-2">
                      <Eye className="w-4 h-4 text-[#68758A]" />
                      {ar ? "معاينة الوثيقة المطبوعة للتقييم" : "Aperçu en direct du document adapté"}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        handleSpeakText(
                          evaluation.questions.map((q, i) => `Question ${i + 1} : ${currentStudent.adaptations.includes("simple") ? q.simple : q.full}`).join(". ")
                        )
                      }
                      className="min-h-[44px] text-xs bg-[#F6F8FB] hover:bg-[#E8EEF8] text-[#0B172A] border border-[#DFE5EE] px-3 py-2 rounded-[8px] flex items-center gap-1.5 font-medium transition-colors"
                      title={ar ? "قراءة صوتية" : "Écouter la lecture vocale"}
                    >
                      <Volume2 className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                      <span>{ar ? "استماع" : "Lecture vocale"}</span>
                    </button>
                  </div>

                  {/* Rendered Document Sheet Container */}
                  <div
                    style={{
                      backgroundColor: currentStudent.adaptations.includes("contrast") ? "#000000" : "#ffffff",
                      color: currentStudent.adaptations.includes("contrast") ? "#FFFF00" : "#0A192F",
                      fontFamily: currentStudent.adaptations.includes("font") ? "Verdana, Tahoma, sans-serif" : "inherit",
                      fontSize: currentStudent.adaptations.includes("big") ? "17px" : "13.5px",
                      lineHeight: currentStudent.adaptations.includes("font") ? 1.9 : 1.6,
                      letterSpacing: currentStudent.adaptations.includes("font") ? "0.04em" : "normal",
                    }}
                    className="p-6 border border-slate-300 rounded-xl min-h-[380px] shadow-inner space-y-4 transition-all"
                  >
                    <div>
                      <h4 className="font-bold text-lg">{evaluation.title}</h4>
                      <div className="text-xs opacity-75 mt-0.5">
                        {ar ? `التلميذ : ${currentStudent.displayName}` : `Élève : ${currentStudent.displayName}`} ·{" "}
                        {currentStudent.adaptations.includes("time")
                          ? `${Math.round(evaluation.durationMinutes * 1.33)} min (tiers-temps +33 %)`
                          : `${evaluation.durationMinutes} min`}
                        {currentStudent.adaptations.includes("pauses") ? " · pauses courtes régulières" : ""}
                      </div>
                    </div>

                    <div className="border-t border-current/20 pt-3 space-y-4">
                      {evaluation.questions.map((q, i) => {
                        const isSimple = currentStudent.adaptations.includes("simple");
                        const isSteps = currentStudent.adaptations.includes("steps");
                        const isPictos = currentStudent.adaptations.includes("pictos");
                        const isOral = currentStudent.adaptations.includes("oral");
                        return (
                          <div key={i} className="space-y-1">
                            <div className="font-semibold flex items-start gap-2">
                              {isPictos && (
                                <span className="inline-block px-1.5 py-0.5 bg-current/10 rounded text-xs font-mono">
                                  {q.icon}
                                </span>
                              )}
                              <span>
                                {isSteps ? `Étape ${i + 1} sur ${evaluation.questions.length} : ` : `${i + 1}. `}
                                {isSimple ? q.simple : q.full}
                              </span>
                            </div>
                            {isOral && (
                              <div className="text-xs opacity-80 ps-5 italic">
                                🎤 {ar ? "يمكنك الإجابة شفوياً." : "Tu peux répondre à l'oral."}
                              </div>
                            )}
                            <div className="border-b border-dashed border-current/30 pt-4" />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Step 2: Télécharger (Summary table & ZIP archive) */}
          {testStep === 2 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/80 pb-4">
                <div>
                  <h3 className="text-base font-bold text-[#0A192F]">
                    {ar ? "تنزيل الوثائق المهيأة للقسم بالكامل" : "Téléchargement des épreuves adaptées"}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {ar
                      ? "قم بتنزيل مستند كل تلميذ على حدة بصيغة Word (.docx) أو قم بتنزيل حزمة كاملة بصيغة ZIP."
                      : "Chaque fichier Word contient les polices agrandies, consignes FALC et balises OpenXML correspondantes."}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleDownloadAllZip}
                  disabled={isExporting}
                  className="bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-50 text-white text-xs font-semibold px-4 py-2.5 rounded-xl inline-flex items-center gap-2 shadow-xs transition-colors"
                >
                  <FolderArchive className="w-4 h-4" />
                  <span>{ar ? "تنزيل أرشيف القسم (.zip)" : "Tout télécharger (.zip)"}</span>
                </button>
              </div>

              {/* Table of students */}
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-start">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[11px]">
                      <th className="py-2.5 text-start">{ar ? "التلميذ" : "Élève"}</th>
                      <th className="py-2.5 text-start">{ar ? "التكييفات المضمنة" : "Aménagements"}</th>
                      <th className="py-2.5 text-start">{ar ? "الحالة" : "Statut"}</th>
                      <th className="py-2.5 text-end">{ar ? "إجراء" : "Action"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {students.map((st) => (
                      <tr key={st.id} className="hover:bg-slate-50/70">
                        <td className="py-3 font-bold text-slate-800">{st.displayName}</td>
                        <td className="py-3">
                          <div className="flex flex-wrap gap-1">
                            {st.adaptations.length > 0 ? (
                              st.adaptations.map((ak) => (
                                <span
                                  key={ak}
                                  className="text-[11px] bg-[#F6F8FB] border border-[#DFE5EE] text-[#475569] px-2 py-0.5 rounded-[6px]"
                                >
                                  {getAdaptationLabel(ak)}
                                </span>
                              ))
                            ) : (
                              <span className="text-[#68758A] italic">{ar ? "بدون تكييف" : "Standard"}</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                              st.downloadStatus === "TELECHARGE"
                                ? "bg-emerald-50 text-[#14765A] border border-emerald-200"
                                : "bg-amber-50 text-amber-800 border border-amber-200"
                            }`}
                          >
                            {st.downloadStatus === "TELECHARGE"
                              ? ar
                                ? "تم التنزيل"
                                : "Téléchargé"
                              : ar
                              ? "في انتظار التنزيل"
                              : "À télécharger"}
                          </span>
                        </td>
                        <td className="py-3 text-end">
                          <button
                            type="button"
                            onClick={() => handleDownloadDocx(st)}
                            className="min-h-[44px] bg-white hover:bg-[#F6F8FB] text-[#2559D6] border border-[#C9D2DF] text-xs font-semibold px-3 py-2 rounded-[8px] inline-flex items-center gap-1.5 transition-all active:scale-[0.97] motion-reduce:transition-none"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span dir="ltr">.docx</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* =========================================================================
          TAB 3: GÉNÉRATEUR D'ADAPTATIONS RAPIDE (TEXTE / LEÇON)
      ========================================================================= */}
      {activeTab === "gen" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white border border-[#DFE5EE] rounded-[12px] p-4 shadow-xs space-y-3">
              <div className="text-xs font-bold text-[#68758A] uppercase tracking-wider">
                {ar ? "الصق أي نص أو محتوى درس هنا" : "Texte à adapter"}
              </div>
              <textarea
                rows={6}
                value={genInput}
                onChange={(e) => setGenInput(e.target.value)}
                placeholder={ar ? "اكتب أو الصق نصاً لتكييفه فورياً..." : "Collez ou écrivez un texte..."}
                className="w-full text-sm leading-relaxed bg-[#F6F8FB] border border-[#C9D2DF] rounded-[10px] p-3 text-[#0B172A] placeholder-[#68758A] focus:outline-none focus:ring-2 focus:ring-[#2559D6]/20 focus:border-[#2559D6]"
              />

              {/* Aménagements Toggle */}
              <div className="space-y-2 pt-2 border-t border-[#DFE5EE]">
                <div className="text-xs font-bold text-[#68758A] uppercase tracking-wider">
                  {ar ? "تطبيق التكييفات" : "Aménagements"}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(Object.keys(ADAPTATIONS) as AdaptationKey[]).map((ak) => {
                    const active = currentStudent?.adaptations.includes(ak);
                    return (
                      <button
                        key={ak}
                        type="button"
                        onClick={() => toggleStudentAdaptation(ak)}
                        className={`min-h-[44px] text-xs px-3 py-2 rounded-[8px] border font-medium transition-all active:scale-[0.97] motion-reduce:transition-none ${
                          active
                            ? "bg-[#0B172A] text-white border-[#0B172A]"
                            : "bg-white text-[#475569] border-[#DFE5EE] hover:bg-[#F6F8FB]"
                        }`}
                      >
                        <span>{ar ? ADAPTATIONS[ak].labelAr : ADAPTATIONS[ak].labelFr}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    const customTest = {
                      title: "Texte adapté en classe",
                      durationMinutes: 0,
                      questions: genInput
                        .split(/(?<=[.!?])\s+/)
                        .filter(Boolean)
                        .map((s, idx) => ({ full: s, simple: s, icon: String(idx + 1) })),
                    };
                    const zip = generateDocxZip(currentStudent, customTest);
                    zip.generateAsync({ type: "blob" }).then((blob) => {
                      downloadBlob(blob, `Texte_adapte_${currentStudent.displayName}.docx`);
                    });
                  }}
                  className="flex-1 min-h-[44px] bg-[#2559D6] hover:bg-[#1745B8] text-white text-xs font-semibold py-2.5 px-4 rounded-[8px] flex items-center justify-center gap-2 transition-all active:scale-[0.97] motion-reduce:transition-none"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{ar ? "تصدير Word (.docx)" : "Exporter Word (.docx)"}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Right Live Preview */}
          <div className="lg:col-span-7">
            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-slate-200/80 pb-3">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-2">
                  <Eye className="w-4 h-4 text-slate-400" />
                  {ar ? "المعاينة الفورية للنص المكيف" : "Aperçu du texte adapté"}
                </span>
                <button
                  type="button"
                  onClick={() => handleSpeakText(genInput)}
                  className="text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 px-2.5 py-1 rounded-lg flex items-center gap-1.5 font-medium transition-colors"
                >
                  <Volume2 className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                  <span>{ar ? "استماع" : "Lecture vocale"}</span>
                </button>
              </div>

              <div
                style={{
                  backgroundColor: currentStudent.adaptations.includes("contrast") ? "#000000" : "#ffffff",
                  color: currentStudent.adaptations.includes("contrast") ? "#FFFF00" : "#0A192F",
                  fontFamily: currentStudent.adaptations.includes("font") ? "Verdana, Tahoma, sans-serif" : "inherit",
                  fontSize: currentStudent.adaptations.includes("big") ? "18px" : "14px",
                  lineHeight: currentStudent.adaptations.includes("font") ? 1.9 : 1.6,
                  letterSpacing: currentStudent.adaptations.includes("font") ? "0.04em" : "normal",
                }}
                className="p-6 border border-slate-300 rounded-xl min-h-[300px] shadow-inner space-y-3"
              >
                <h4 className="font-bold text-base">{ar ? "النص المكيف للتلميذ" : "Texte adapté"}</h4>
                <div className="space-y-3">
                  {genInput
                    .split(/(?<=[.!?])\s+/)
                    .filter(Boolean)
                    .map((sentence, idx) => (
                      <p key={idx} className="flex items-start gap-2">
                        {currentStudent.adaptations.includes("steps") && (
                          <span className="font-bold opacity-80 text-xs mt-0.5">Étape {idx + 1} :</span>
                        )}
                        <span>{sentence}</span>
                      </p>
                    ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          TAB 4: QUE FAIRE EN CLASSE (REFLEX GUIDES + SPECIALIST TIPS)
      ========================================================================= */}
      {activeTab === "faq" && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs">
            <h3 className="text-base font-bold text-[#0A192F] flex items-center gap-2">
              <HelpCircle className="w-5 h-5 text-[var(--brand-primary)]" />
              <span>
                {ar
                  ? `التوجيهات البيداغوجية المناسبة لحالة : ${currentStudent.displayName}`
                  : `Que faire en classe pour ${currentStudent.displayName}`}
              </span>
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              {ar
                ? "دليل الإجراءات الفورية والسلوكيات الموصى بها في القسم، مصادق عليها من طرف الأخصائيين النفسيين ومستشاري الإدماج المدرسي."
                : "Guides réflexes et conseils pratiques validés par nos spécialistes pour chaque situation vécue."}
            </p>
          </div>

          {currentStudent.difficulties.length > 0 ? (
            <div className="space-y-6">
              {currentStudent.difficulties.map((dk) => {
                const diffDef = DIFFICULTIES[dk];
                const color = getColor(dk);
                // Also get specialist tips for this difficulty
                const matchingTips = tips.filter((t) => t.difficultyKey === dk);

                return (
                  <div key={dk} className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
                    <div className="flex items-center gap-2 border-b border-[#DFE5EE] pb-2.5">
                      <span className="w-3 h-3 rounded-full" style={{ backgroundColor: color }} />
                      <h4 className="text-sm font-bold text-[#0B172A] uppercase tracking-wider">
                        {diffDef?.[ar ? "labelAr" : "labelFr"] || dk}
                      </h4>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* Built-in reflex tips */}
                      {diffDef?.reflexTips.map((tip, idx) => (
                        <div
                          key={idx}
                          style={{ borderInlineStartColor: color }}
                          className="border border-[#DFE5EE] border-s-4 rounded-[10px] p-4 bg-[#F6F8FB] space-y-2"
                        >
                          <div className="text-xs font-bold text-[#0B172A]">{tip.situation}</div>
                          <div>
                            <span className="text-[11px] font-bold text-[#14765A] uppercase tracking-wider block">
                              {ar ? "ما يجب فعله :" : "Que faire :"}
                            </span>
                            <p className="text-xs text-[#475569] mt-0.5 leading-relaxed">{tip.whatToDo}</p>
                          </div>
                          <div>
                            <span className="text-[11px] font-bold text-[#B91C1C] uppercase tracking-wider block">
                              {ar ? "ما يجب تجنبه :" : "À éviter :"}
                            </span>
                            <p className="text-xs text-[#475569] mt-0.5 leading-relaxed">{tip.whatToAvoid}</p>
                          </div>
                          <div className="pt-1">
                            <button
                              type="button"
                              onClick={() => handleAppendTipToNote(`${tip.situation} : ${tip.whatToDo}`)}
                              className="min-h-[44px] text-xs text-[#2559D6] font-semibold hover:underline inline-flex items-center gap-1.5"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>{ar ? "إضافة إلى بطاقة التلميذ" : "Ajouter à la fiche de l'élève"}</span>
                            </button>
                          </div>
                        </div>
                      ))}

                      {/* Specialist-Published Tips from Database */}
                      {matchingTips.map((tip) => (
                        <div
                          key={tip.id}
                          style={{ borderInlineStartColor: color }}
                          className="border border-slate-200 border-s-4 rounded-xl p-4 bg-blue-50/40 space-y-2 relative"
                        >
                          <span className="text-[9.5px] bg-[var(--brand-primary)] text-white font-semibold px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                            <Sparkles className="w-2.5 h-2.5" />
                            <span>{ar ? "نصيحة أخصائي معتمد" : "Conseil spécialiste"}</span>
                          </span>
                          <div className="text-xs font-bold text-[#0A192F]">{tip.situationTitle}</div>
                          <div>
                            <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider block">
                              {ar ? "التدخل المقترح :" : "Que faire :"}
                            </span>
                            <p className="text-xs text-slate-700 mt-0.5">{tip.whatToDo}</p>
                          </div>
                          {tip.whatToAvoid && (
                            <div>
                              <span className="text-[10px] font-bold text-red-600 uppercase tracking-wider block">
                                {ar ? "تنبيه وسلوك ممنوع :" : "À éviter :"}
                              </span>
                              <p className="text-xs text-slate-600 mt-0.5">{tip.whatToAvoid}</p>
                            </div>
                          )}
                          <div className="text-[10px] text-slate-400 italic">
                            {ar ? `المصدر : ${tip.authorName}` : `Publié par : ${tip.authorName}`}
                          </div>
                          <div className="pt-1">
                            <button
                              type="button"
                              onClick={() => handleAppendTipToNote(`${tip.situationTitle} : ${tip.whatToDo}`)}
                              className="text-[11px] text-[var(--brand-primary)] font-semibold hover:underline inline-flex items-center gap-1"
                            >
                              <Plus className="w-3 h-3" />
                              <span>{ar ? "إضافة إلى بطاقة التلميذ" : "Ajouter à la fiche de l'élève"}</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-slate-400 space-y-2">
              <AlertCircle className="w-6 h-6 mx-auto text-slate-300" />
              <p className="text-xs">
                {ar
                  ? "لم يتم تحديد أي صعوبة لهذا التلميذ. يمكنك إضافة صعوبة في تبويب « قسمي الدامج » لعرض التوصيات."
                  : "Aucune difficulté déclarée pour cet élève. Ajoutez-en une dans « Ma classe inclusive » pour afficher les conseils."}
              </p>
            </div>
          )}
        </div>
      )}

      {/* =========================================================================
          TAB 5: RESSOURCES ADAPTÉES
      ========================================================================= */}
      {activeTab === "res" && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs">
            <h3 className="text-base font-bold text-[#0A192F] flex items-center gap-2">
              <Library className="w-5 h-5 text-[var(--brand-primary)]" />
              <span>{ar ? "المكتبة البيداغوجية التشاركية للموارد المكيفة" : "Ressources adaptées"}</span>
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              {ar
                ? "نماذج وثائق وتمارين وجذاذات جاهزة للتحميل والاستعمال في القسم."
                : "Documents, fiches simplifiées et supports visuels classés par besoin."}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {(Object.keys(DIFFICULTIES) as DifficultyKey[]).flatMap((dk) => {
              const diffDef = DIFFICULTIES[dk];
              const color = getColor(dk);
              return diffDef.resources.map((res, i) => (
                <div
                  key={`${dk}-${i}`}
                  style={{ borderInlineStartColor: color }}
                  className="bg-white border border-[#DFE5EE] border-s-4 rounded-[12px] p-4 shadow-xs space-y-2.5 hover:shadow-sm transition-shadow"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      style={{ backgroundColor: `${color}15`, color }}
                      className="text-[11px] font-bold px-2 py-0.5 rounded-[6px]"
                    >
                      {ar ? diffDef.labelAr : diffDef.labelFr}
                    </span>
                    <span className="text-[11px] text-[#68758A]">{res.discipline}</span>
                  </div>
                  <div className="text-xs font-bold text-[#0B172A]">{res.title}</div>
                  <div className="text-xs text-[#68758A]">{res.category}</div>
                  <div className="pt-2 border-t border-[#DFE5EE] flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#14765A] font-medium">
                      {ar ? "متاح للطباعة" : "Prêt à imprimer"}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const sampleDoc = {
                          title: res.title,
                          durationMinutes: 30,
                          questions: [
                            { full: `Exercice support : ${res.title}`, simple: res.title, icon: "•" },
                          ],
                        };
                        const zip = generateDocxZip(currentStudent, sampleDoc);
                        zip.generateAsync({ type: "blob" }).then((b) => downloadBlob(b, `${res.title}.docx`));
                      }}
                      className="min-h-[44px] text-xs text-[#2559D6] font-semibold hover:underline inline-flex items-center gap-1.5 px-2"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{ar ? "تنزيل" : "Télécharger"}</span>
                    </button>
                  </div>
                </div>
              ));
            })}
          </div>
        </div>
      )}

      {/* =========================================================================
          TAB 6: PALETTES & COULEURS ACCESSIBLES
      ========================================================================= */}
      {activeTab === "col" && (
        <div className="bg-white border border-[#DFE5EE] rounded-[12px] p-5 sm:p-6 shadow-xs space-y-6">
          <div>
            <h3 className="text-base font-bold text-[#0B172A] flex items-center gap-2">
              <Palette className="w-5 h-5 text-[#2559D6]" />
              <span>{ar ? "لوحات الألوان وتخصيص الصعوبات" : "Palettes de couleurs & Daltonisme"}</span>
            </h3>
            <p className="text-xs text-[#68758A] mt-1">
              {ar
                ? "اختر لوحة جاهزة تراعي عمى الألوان (Okabe-Ito) أو خصص الألوان وفق نظام مؤسستك."
                : "Choisissez un profil colorimétrique adapté (notamment Daltonien colorblind-safe) ou personnalisez chaque couleur."}
            </p>
          </div>

          {/* Preset Buttons */}
          <div className="space-y-2">
            <div className="text-xs font-bold text-[#68758A] uppercase tracking-wider">
              {ar ? "النماذج المسبقة" : "Préréglages disponibles"}
            </div>
            <div className="flex flex-wrap gap-2">
              {(["Classique", "Pastel", "Daltonien"] as const).map((p) => {
                const active = palettePreset === p;
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => handlePaletteSelect(p)}
                    className={`min-h-[44px] text-xs px-3.5 py-2 rounded-[8px] border font-bold transition-all active:scale-[0.97] motion-reduce:transition-none flex items-center gap-2 ${
                      active
                        ? "bg-[#0B172A] text-white border-[#0B172A]"
                        : "bg-[#F6F8FB] text-[#0B172A] border-[#DFE5EE] hover:bg-[#E8EEF8]"
                    }`}
                  >
                    <span>{p}</span>
                    <div className="flex items-center gap-1">
                      {COLOR_PALETTES[p].map((c: string, i: number) => (
                        <span key={i} className="w-2 h-2 rounded-full" style={{ backgroundColor: c }} />
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Individual Color Pickers */}
          <div className="space-y-3 pt-3 border-t border-[#DFE5EE]">
            <div className="text-xs font-bold text-[#68758A] uppercase tracking-wider">
              {ar ? "تخصيص الألوان لكل صعوبة" : "Personnalisation fine"}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {(Object.keys(DIFFICULTIES) as DifficultyKey[]).map((dk) => {
                const currentColor = getColor(dk);
                return (
                  <label
                    key={dk}
                    className="min-h-[44px] flex items-center justify-between p-3 rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] hover:bg-white cursor-pointer"
                  >
                    <span className="text-xs font-semibold text-[#0B172A]">
                      {ar ? DIFFICULTIES[dk].labelAr : DIFFICULTIES[dk].labelFr}
                    </span>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={currentColor}
                        onChange={(e) => handleColorChange(dk, e.target.value)}
                        className="w-8 h-8 rounded-[6px] border-0 cursor-pointer p-0 bg-transparent"
                      />
                      <span className="text-xs font-mono text-[#68758A] uppercase" dir="ltr">
                        {currentColor}
                      </span>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
