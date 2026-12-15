import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const roots = ["src", "scripts"];
const forbidden = [
  { label: "ts-ignore", pattern: /@ts-ignore/g },
  { label: "dangerouslySetInnerHTML", pattern: /dangerouslySetInnerHTML/g },
  { label: "dynamic eval", pattern: /\beval\s*\(/g },
  { label: "Function constructor", pattern: /new\s+Function\s*\(/g },
  { label: "shell execution", pattern: /node:child_process|child_process/g },
  { label: "dead href", pattern: /href=["']#["']/g },
];

async function filesUnder(dir: string): Promise<string[]> {
  const result: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...await filesUnder(full));
    else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry.name)) result.push(full);
  }
  return result;
}

const AUTH_GET_SESSION_ALLOWLIST = new Set([
  "src/app/api/auth/assurance/channels/route.ts",
  "src/app/api/auth/assurance/send-otp/route.ts",
  "src/app/api/auth/assurance/status/route.ts",
  "src/app/api/auth/assurance/verify-otp/route.ts",
  "src/app/api/auth/check-availability/route.ts",
  "src/app/api/auth/login-tracking/route.ts",
  "src/app/api/auth/post-login/route.ts",
  "src/app/api/auth/profile/complete/route.ts",
]);

import { auditAllRoutes } from "./audit-route-handlers";

export function findSecurityAuditFindings(filePath: string, content: string): string[] {
  const findings: string[] = [];
  for (const rule of forbidden) {
    if (rule.pattern.test(content)) findings.push(`${rule.label}: ${filePath}`);
    rule.pattern.lastIndex = 0;
  }
  // sql.raw is allowed only with a local security justification comment.
  if (/sql\.raw\s*\(/.test(content) && !/SECURITY:\s*sql\.raw/i.test(content)) {
    findings.push(`unreviewed sql.raw: ${filePath}`);
  }
  const normalized = filePath.replace(/\\/g, "/");
  if (
    normalized.startsWith("src/app/api/") &&
    /\bauth\.api\.getSession\s*\(/.test(content) &&
    !AUTH_GET_SESSION_ALLOWLIST.has(normalized)
  ) {
    findings.push(`direct auth.api.getSession outside auth allowlist: ${filePath}`);
  }
  if (
    normalized.startsWith("src/app/api/") &&
    /\bgetFreshPrimarySession\s*\(/.test(content) &&
    !/\bgetSessionAssurance\s*\(/.test(content)
  ) {
    findings.push(`getFreshPrimarySession without getSessionAssurance: ${filePath}`);
  }
  return findings;
}

async function main() {
  const files = (await Promise.all(roots.map(filesUnder))).flat();
  const findings: string[] = [];
  for (const file of files) {
    if (file.endsWith("scripts/security-audit.ts")) continue;
    const content = await readFile(file, "utf8");
    findings.push(...findSecurityAuditFindings(file, content));
  }

  const routeAudit = await auditAllRoutes();
  if (routeAudit.gaps.length) {
    for (const gap of routeAudit.gaps) {
      for (const issue of gap.issues) {
        findings.push(`route audit gap (${issue}): ${gap.file}`);
      }
    }
  }

  if (findings.length) {
    console.error("Security audit failed:\n" + findings.map((item) => ` - ${item}`).join("\n"));
    process.exitCode = 1;
    return;
  }
  console.log(`Security audit passed across ${files.length} source files and ${routeAudit.total} mutating routes.`);
}

if (process.argv[1]?.endsWith("security-audit.ts")) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
