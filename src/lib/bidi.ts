export type BidiRun = {
  text: string;
  dir?: "ltr";
};

const EMBEDDED_LTR_TOKEN_RE =
  /([A-Za-z][A-Za-z0-9]*(?:[-./:+][A-Za-z0-9]+)*|\d+(?:\s*[/.-]\s*\d+)+)/g;

/**
 * Splits mixed RTL/LTR strings (e.g., Arabic prose containing Latin terms like
 * "DSM-5", "AVS", "TSA", or numeric ratios like "4/5") into isolated runs so
 * embedded tokens keep left-to-right internal character order inside RTL UI.
 */
export function splitBidiRuns(text: string): BidiRun[] {
  if (!text) return [];

  const runs: BidiRun[] = [];
  let cursor = 0;

  for (const match of text.matchAll(EMBEDDED_LTR_TOKEN_RE)) {
    const idx = match.index ?? 0;
    const token = match[0];
    if (idx > cursor) {
      runs.push({ text: text.slice(cursor, idx) });
    }
    runs.push({ text: token, dir: "ltr" });
    cursor = idx + token.length;
  }

  if (cursor < text.length) {
    runs.push({ text: text.slice(cursor) });
  }

  return runs;
}
