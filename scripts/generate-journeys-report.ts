import fs from "node:fs";
import path from "node:path";

type AuditRecord = {
  space: string;
  slug: string;
  route: string;
  locale: string;
  viewport: string;
  url: string;
  finalUrl: string;
  httpStatus: number | null;
  httpErrors: Array<{ url: string; status: number }>;
  consoleErrors: string[];
  screenshot: string;
  fullScreenshot: string;
  overflowX: boolean;
  scrollWidth: number;
  innerWidth: number;
  dir: string;
  h1: string | null;
  offscreen: string[];
  smallTargets: string[];
  brokenImages: string[];
};

function escapeHtml(val: string): string {
  return val
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function main() {
  const reportDir = path.resolve(process.env.ANEI_JOURNEYS_REPORT_DIR || "test-results/journeys-report");
  const auditDir = path.resolve(process.env.ANEI_AUDIT_DIR || path.join(reportDir, "audit"));
  const journeyShotsDir = path.resolve(process.env.ANEI_JOURNEY_SCREENSHOTS || path.join(reportDir, "journey-shots"));
  const playwrightJsonPath = path.join(reportDir, "playwright-results.json");

  fs.mkdirSync(reportDir, { recursive: true });

  const spacesOrder = ["PUBLIC", "STUDENT", "TEACHER", "AVS", "PARENT", "SPECIALIST", "ORGANIZATION", "ADMIN"];
  const allAuditRecords: AuditRecord[] = [];

  for (const space of spacesOrder) {
    const file = path.join(auditDir, `${space}.json`);
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as AuditRecord[];
      allAuditRecords.push(...parsed);
    }
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    totalPagesChecked: allAuditRecords.length,
    overflowCount: allAuditRecords.filter((r) => r.overflowX).length,
    offscreenPagesCount: allAuditRecords.filter((r) => r.offscreen.length > 0).length,
    consoleErrorPagesCount: allAuditRecords.filter((r) => r.consoleErrors.length > 0).length,
    httpErrorPagesCount: allAuditRecords.filter((r) => (r.httpStatus !== null && r.httpStatus >= 400) || r.httpErrors.length > 0).length,
    brokenImagePagesCount: allAuditRecords.filter((r) => r.brokenImages.length > 0).length,
    smallTargetPagesCount: allAuditRecords.filter((r) => r.smallTargets.length > 0).length,
    records: allAuditRecords,
  };

  fs.writeFileSync(path.join(reportDir, "audit-summary.json"), JSON.stringify(summary, null, 2));

  // Parse Playwright results if present
  const specResults: Array<{ title: string; file: string; status: string; durationMs: number; error?: string }> = [];
  if (fs.existsSync(playwrightJsonPath)) {
    try {
      const pwJson = JSON.parse(fs.readFileSync(playwrightJsonPath, "utf8")) as {
        suites?: Array<unknown>;
      };
      const walkSuite = (suite: Record<string, unknown>, prefix = "") => {
        const title = suite.title ? (prefix ? `${prefix} › ${String(suite.title)}` : String(suite.title)) : prefix;
        const specs = Array.isArray(suite.specs) ? (suite.specs as Array<Record<string, unknown>>) : [];
        for (const spec of specs) {
          const tests = Array.isArray(spec.tests) ? (spec.tests as Array<Record<string, unknown>>) : [];
          for (const t of tests) {
            const results = Array.isArray(t.results) ? (t.results as Array<Record<string, unknown>>) : [];
            const last = results[results.length - 1] ?? {};
            const errObj = last.error as { message?: string } | undefined;
            specResults.push({
              title: `${title ? title + " › " : ""}${String(spec.title ?? "")}`,
              file: String(spec.file ?? ""),
              status: String(last.status ?? "unknown"),
              durationMs: Number(last.duration ?? 0),
              error: errObj?.message?.slice(0, 400),
            });
          }
        }
        const children = Array.isArray(suite.suites) ? (suite.suites as Array<Record<string, unknown>>) : [];
        for (const child of children) walkSuite(child, title);
      };
      for (const s of (pwJson.suites ?? []) as Array<Record<string, unknown>>) {
        walkSuite(s);
      }
    } catch {
      // Ignore malformed JSON
    }
  }

  const journeyShots = fs.existsSync(journeyShotsDir)
    ? fs.readdirSync(journeyShotsDir).filter((f) => f.endsWith(".png")).sort()
    : [];

  const groupedAudit = new Map<string, AuditRecord[]>();
  for (const r of allAuditRecords) {
    const list = groupedAudit.get(r.space) ?? [];
    list.push(r);
    groupedAudit.set(r.space, list);
  }

  const html = `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>ANEI Round 4 QA Journeys & UX Audit Summary</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #f6f8fb; color: #0b172a; margin: 0; padding: 24px; line-height: 1.5; }
    .wrap { max-width: 1360px; margin: 0 auto; display: grid; gap: 24px; }
    .card { background: #fff; border: 1px solid #dfe5ee; border-radius: 12px; padding: 20px; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; }
    .kpi { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px; }
    .kpi strong { display: block; font-size: 24px; margin-top: 4px; }
    .bad { color: #b91c1c; }
    .ok { color: #14765a; }
    .warn { color: #b45309; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { border-bottom: 1px solid #e2e8f0; padding: 8px 10px; text-align: left; vertical-align: top; }
    th { background: #f8fafc; font-weight: 700; }
    .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; }
    .pill-pass { background: #eaf6f1; color: #14765a; }
    .pill-fail { background: #fef2f2; color: #b91c1c; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; }
    .shot { border: 1px solid #dfe5ee; border-radius: 10px; overflow: hidden; background: #fff; }
    .shot img { width: 100%; height: 170px; object-fit: cover; object-position: top; display: block; border-bottom: 1px solid #e2e8f0; }
    .shot .meta { padding: 10px; font-size: 12px; }
    code { font-size: 11px; background: #f1f5f9; padding: 1px 4px; border-radius: 4px; }
  </style>
</head>
<body>
  <div class="wrap">
    <header class="card">
      <h1>ANEI Round 4 — QA Journeys &amp; UX Audit</h1>
      <p>Generated at <code>${escapeHtml(summary.generatedAt)}</code></p>
      <div class="kpis">
        <div class="kpi"><span>Audited Pages</span><strong>${summary.totalPagesChecked}</strong></div>
        <div class="kpi"><span>Overflow</span><strong class="${summary.overflowCount ? "bad" : "ok"}">${summary.overflowCount}</strong></div>
        <div class="kpi"><span>Off-screen Controls</span><strong class="${summary.offscreenPagesCount ? "bad" : "ok"}">${summary.offscreenPagesCount}</strong></div>
        <div class="kpi"><span>Console Errors</span><strong class="${summary.consoleErrorPagesCount ? "bad" : "ok"}">${summary.consoleErrorPagesCount}</strong></div>
        <div class="kpi"><span>HTTP &ge; 400</span><strong class="${summary.httpErrorPagesCount ? "bad" : "ok"}">${summary.httpErrorPagesCount}</strong></div>
        <div class="kpi"><span>Broken Images</span><strong class="${summary.brokenImagePagesCount ? "bad" : "ok"}">${summary.brokenImagePagesCount}</strong></div>
        <div class="kpi"><span>Pages w/ &lt;44px Targets</span><strong class="${summary.smallTargetPagesCount ? "warn" : "ok"}">${summary.smallTargetPagesCount}</strong></div>
      </div>
    </header>

    ${specResults.length ? `
    <section class="card">
      <h2>Playwright Results</h2>
      <table>
        <thead><tr><th>Test</th><th>File</th><th>Status</th><th>Duration</th><th>Error</th></tr></thead>
        <tbody>
          ${specResults.map((s) => `
            <tr>
              <td>${escapeHtml(s.title)}</td>
              <td><code>${escapeHtml(s.file)}</code></td>
              <td><span class="pill ${s.status === "passed" ? "pill-pass" : "pill-fail"}">${escapeHtml(s.status)}</span></td>
              <td>${Math.round(s.durationMs / 1000)}s</td>
              <td>${s.error ? `<code>${escapeHtml(s.error)}</code>` : "—"}</td>
            </tr>`).join("")}
        </tbody>
      </table>
    </section>` : ""}

    ${journeyShots.length ? `
    <section class="card">
      <h2>Journey Screenshots (${journeyShots.length})</h2>
      <div class="grid">
        ${journeyShots.map((f) => `
          <div class="shot">
            <a href="journey-shots/${escapeHtml(f)}" target="_blank"><img src="journey-shots/${escapeHtml(f)}" alt="${escapeHtml(f)}" loading="lazy" /></a>
            <div class="meta"><strong>${escapeHtml(f)}</strong></div>
          </div>`).join("")}
      </div>
    </section>` : ""}

    ${Array.from(groupedAudit.entries()).map(([space, rows]) => `
    <section class="card">
      <h2>Space: ${escapeHtml(space)} (${rows.length} views)</h2>
      <table>
        <thead><tr><th>Locale</th><th>Viewport</th><th>Route</th><th>HTTP</th><th>Overflow</th><th>Offscreen</th><th>Console / HTTP</th><th>&lt;44px</th><th>Screenshot</th></tr></thead>
        <tbody>
          ${rows.map((r) => `
            <tr>
              <td>${escapeHtml(r.locale.toUpperCase())}</td>
              <td>${escapeHtml(r.viewport)}</td>
              <td><code>${escapeHtml(r.url)}</code></td>
              <td class="${r.httpStatus && r.httpStatus >= 400 ? "bad" : ""}">${r.httpStatus ?? "—"}</td>
              <td class="${r.overflowX ? "bad" : "ok"}">${r.overflowX ? `YES (${r.scrollWidth}/${r.innerWidth})` : "0"}</td>
              <td class="${r.offscreen.length ? "bad" : "ok"}">${r.offscreen.length ? escapeHtml(r.offscreen.join(" | ")) : "0"}</td>
              <td class="${r.consoleErrors.length || r.httpErrors.length ? "bad" : "ok"}">${escapeHtml([...r.consoleErrors, ...r.httpErrors.map((e) => `${e.status} ${e.url}`)].join(" | ") || "0")}</td>
              <td class="${r.smallTargets.length ? "warn" : "ok"}">${r.smallTargets.length}</td>
              <td><a href="audit/${escapeHtml(r.screenshot)}" target="_blank">view</a> · <a href="audit/${escapeHtml(r.fullScreenshot)}" target="_blank">full</a></td>
            </tr>`).join("")}
        </tbody>
      </table>
    </section>`).join("")}
  </div>
</body>
</html>`;

  fs.writeFileSync(path.join(reportDir, "index.html"), html);
  console.log(`Generated ${path.join(reportDir, "index.html")} (${allAuditRecords.length} audit views, ${journeyShots.length} journey shots).`);
}

main();
