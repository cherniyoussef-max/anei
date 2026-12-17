import path from "node:path";

/**
 * Folder for QA report screenshots. Defaults to test-results/qa-reports/<name> so runs work on any
 * machine (CI included); set ANEI_E2E_REPORT_DIR (for example the agents' briefs/reports folder)
 * to keep them somewhere else.
 */
export function reportScreenshotDir(name: string): string {
  const base = process.env.ANEI_E2E_REPORT_DIR?.trim() || path.resolve("test-results", "qa-reports");
  return path.join(base, name);
}
