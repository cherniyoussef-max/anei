import { BookOpen, ExternalLink, FileText } from "lucide-react";
import type { Locale } from "@/types";

type DocBlock =
  | { kind: "heading"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "paragraph"; text: string };

function extractDocumentInfo(documentUrl: string, fallbackTypeLabel: string) {
  let rawPath = documentUrl;
  try {
    rawPath = new URL(documentUrl, "https://anei.local").pathname;
  } catch {
    rawPath = documentUrl;
  }
  const lastSegment = rawPath.split("/").filter(Boolean).pop() ?? "";
  let fileName = lastSegment;
  try {
    fileName = decodeURIComponent(lastSegment);
  } catch {
    fileName = lastSegment;
  }
  const extMatch = fileName.match(/\.([a-z0-9]{1,8})$/i);
  const fileType = extMatch ? extMatch[1].toUpperCase() : fallbackTypeLabel;
  return {
    fileName: fileName || fallbackTypeLabel,
    fileType,
  };
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/__(.*?)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .trim();
}

function parseReadingBlocks(raw: string): DocBlock[] {
  const normalized = raw.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const blocks: DocBlock[] = [];
  const pushRuns = (lines: string[]) => {
    let paraBuf: string[] = [];
    let listBuf: string[] = [];
    const flushPara = () => {
      if (paraBuf.length > 0) {
        blocks.push({ kind: "paragraph", text: stripInlineMarkdown(paraBuf.join(" ")) });
        paraBuf = [];
      }
    };
    const flushList = () => {
      if (listBuf.length > 0) {
        blocks.push({ kind: "list", items: listBuf });
        listBuf = [];
      }
    };

    for (const line of lines) {
      if (/^#{1,4}\s+/.test(line)) {
        flushPara();
        flushList();
        blocks.push({
          kind: "heading",
          text: stripInlineMarkdown(line.replace(/^#{1,4}\s+/, "")),
        });
      } else if (/^[-*•]\s+/.test(line)) {
        flushPara();
        listBuf.push(stripInlineMarkdown(line.replace(/^[-*•]\s+/, "")));
      } else {
        flushList();
        paraBuf.push(line);
      }
    }
    flushPara();
    flushList();
  };

  const chunks = normalized.split(/\n{2,}/);
  for (const chunk of chunks) {
    const lines = chunk
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;
    pushRuns(lines);
  }
  return blocks;
}

export function LessonDocumentStage({
  locale,
  lessonTitle,
  documentUrl,
  description,
}: {
  locale: Locale;
  lessonTitle: string;
  documentUrl?: string | null;
  description?: string | null;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  const docInfo = documentUrl
    ? extractDocumentInfo(documentUrl, ar ? "وثيقة" : "DOC")
    : null;
  const readingBlocks = description ? parseReadingBlocks(description) : [];

  const openDocumentLabel = ar
    ? "فتح الوثيقة"
    : en
      ? "Open document"
      : "Ouvrir le document";
  const documentSupportLabel = ar
    ? "وثيقة الدرس"
    : en
      ? "Lesson document"
      : "Support de la leçon";
  const readingFallbackLabel = ar
    ? "درس قرائي"
    : en
      ? "Reading lesson"
      : "Leçon documentaire";

  return (
    <div
      dir={ar ? "rtl" : "ltr"}
      className="lesson-doc-stage"
      data-testid="lesson-document-stage"
    >
      {documentUrl && docInfo && (
        <div className="lesson-doc-card">
          <div className="lesson-doc-card-meta">
            <span className="lesson-doc-type-badge" dir="ltr">
              {docInfo.fileType}
            </span>
            <div className="lesson-doc-card-copy">
              <span className="lesson-doc-card-eyebrow">{documentSupportLabel}</span>
              <strong className="lesson-doc-card-filename" dir="ltr" title={docInfo.fileName}>
                {docInfo.fileName}
              </strong>
            </div>
          </div>

          <a
            href={documentUrl}
            target="_blank"
            rel="noreferrer"
            data-lesson-document-action
            className="lesson-doc-open-btn"
          >
            <FileText size={16} aria-hidden="true" />
            <span>{openDocumentLabel}</span>
            <ExternalLink size={15} className="rtl:-scale-x-100 flex-none" aria-hidden="true" />
          </a>
        </div>
      )}

      {readingBlocks.length > 0 ? (
        <div className="lesson-doc-reading" aria-label={lessonTitle}>
          {readingBlocks.map((block, index) => {
            if (block.kind === "heading") {
              return (
                <h3 key={index} className="lesson-doc-reading-heading">
                  {block.text}
                </h3>
              );
            }
            if (block.kind === "list") {
              return (
                <ul key={index} className="lesson-doc-reading-list">
                  {block.items.map((item, itemIdx) => (
                    <li key={itemIdx}>{item}</li>
                  ))}
                </ul>
              );
            }
            return (
              <p key={index} className="lesson-doc-reading-paragraph">
                {block.text}
              </p>
            );
          })}
        </div>
      ) : !documentUrl ? (
        <div className="lesson-doc-empty-note">
          <BookOpen size={20} className="text-[#2559D6] flex-none" aria-hidden="true" />
          <span>{lessonTitle || readingFallbackLabel}</span>
        </div>
      ) : null}
    </div>
  );
}
