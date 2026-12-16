import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { resolveInputDirection } from "@/components/ui/FormControls";

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, "src");

const DIRECTIONAL_ICON_RE =
  /\b(ChevronLeft|ChevronRight|ArrowLeft|ArrowRight|ChevronsLeft|ChevronsRight|Send|LogOut|ArrowUpRight|ArrowDownRight|ArrowUpLeft|ArrowDownLeft|ArrowLeftRight)\b/;
const ANEI_DIRECTIONAL_ICON_RE = /<Icon\b[^>]*\bname=["'](?:arrow|chevron)["'][^>]*>/g;
const DIRECTIONAL_OPT_OUT_RE = /\/\/\s*bidi-ok:\s*\S+/;

// Cross-agent scope boundary: src/components/learning/** is owned by Agent 10 (see AssessmentPlayer.tsx).
const EXCLUDED_ICON_PREFIXES = ["src/components/learning/"];

function walkTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkTsxFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".tsx")) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

function findUnwrappedDirectionalIcons(
  filePath: string,
  relPath: string,
): Array<{ line: number; text: string }> {
  const raw = fs.readFileSync(filePath, "utf8");
  const lines = raw.split(/\r?\n/);
  const violations: Array<{ line: number; text: string }> = [];

  let inImportBlock = false;
  let inBlockComment = false;
  const skipIconPropCheck = EXCLUDED_ICON_PREFIXES.some((prefix) => relPath.startsWith(prefix));

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (inBlockComment) {
      if (trimmed.includes("*/")) inBlockComment = false;
      continue;
    }
    if (trimmed.startsWith("/*")) {
      if (!trimmed.includes("*/")) inBlockComment = true;
      continue;
    }
    if (trimmed.startsWith("//") || trimmed.startsWith("*")) {
      continue;
    }

    if (/^\s*import\b/.test(line)) {
      if (!trimmed.includes(";") && !trimmed.includes(" from ")) {
        inImportBlock = true;
      }
      continue;
    }
    if (inImportBlock) {
      if (trimmed.includes(" from ") || trimmed.includes(";")) {
        inImportBlock = false;
      }
      continue;
    }

    const prevLine = i > 0 ? lines[i - 1] ?? "" : "";
    const nextLine = i + 1 < lines.length ? lines[i + 1] ?? "" : "";

    if (!skipIconPropCheck) {
      const iconTags = line.match(ANEI_DIRECTIONAL_ICON_RE) ?? [];
      for (const tag of iconTags) {
        if (
          !tag.includes("directional") &&
          !DIRECTIONAL_OPT_OUT_RE.test(line) &&
          !DIRECTIONAL_OPT_OUT_RE.test(prevLine)
        ) {
          violations.push({ line: i + 1, text: tag });
        }
      }
    }

    // Strip quoted string literals (e.g. e.key === "ArrowLeft" or copy "Send message") before checking icon identifiers.
    const withoutStringLiterals = line.replace(/(["'])(?:\\.|(?!\1).)*\1/g, "");
    if (!DIRECTIONAL_ICON_RE.test(withoutStringLiterals)) continue;

    // Context window handles multi-line <DirectionalIcon\n  icon={ArrowRight}\n/> and preceding-line comments.
    const hasMechanism =
      line.includes("DirectionalIcon") ||
      prevLine.includes("DirectionalIcon") ||
      nextLine.includes("DirectionalIcon") ||
      line.includes("rtl:-scale-x-100") ||
      prevLine.includes("rtl:-scale-x-100") ||
      DIRECTIONAL_OPT_OUT_RE.test(line) ||
      DIRECTIONAL_OPT_OUT_RE.test(prevLine);

    if (!hasMechanism) {
      violations.push({ line: i + 1, text: trimmed });
    }
  }

  return violations;
}

test("RTL icon guard: all .tsx files use DirectionalIcon or an explicit bidi-ok comment", () => {
  const tsxFiles = walkTsxFiles(SRC_DIR);
  assert.ok(tsxFiles.length > 0, "Expected .tsx files in src/");

  const failures: string[] = [];

  for (const absPath of tsxFiles) {
    const relPath = path.relative(ROOT, absPath).split(path.sep).join("/");

    const violations = findUnwrappedDirectionalIcons(absPath, relPath);
    for (const v of violations) {
      failures.push(`${relPath}:${v.line}: ${v.text}`);
    }
  }

  assert.equal(
    failures.length,
    0,
    `Directional icons must use <DirectionalIcon>, <Icon directional>, rtl:-scale-x-100, or // bidi-ok: <reason>:\n${failures.join("\n")}`,
  );
});

test("RTL icon contract: Icon and DirectionalIcon apply rtl:-scale-x-100 cleanly", () => {
  const iconSource = fs.readFileSync(path.join(SRC_DIR, "components/ui/Icon.tsx"), "utf8");
  const iconCodeOnly = iconSource
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  assert.match(iconCodeOnly, /export function Icon\b/);
  assert.match(iconCodeOnly, /export function DirectionalIcon\b/);
  assert.match(iconCodeOnly, /rtl:-scale-x-100/);
  assert.ok(
    !iconCodeOnly.includes("rtl:rotate-180"),
    "Icon.tsx code must use horizontal scale mirroring (rtl:-scale-x-100) rather than 180deg rotation",
  );
});

test("Input bidi contract: email/tel/url/number/code resolve to ltr and lang=fr/ar resolve deterministically", () => {
  assert.equal(resolveInputDirection({ type: "email" }), "ltr");
  assert.equal(resolveInputDirection({ type: "tel" }), "ltr");
  assert.equal(resolveInputDirection({ type: "url" }), "ltr");
  assert.equal(resolveInputDirection({ type: "number" }), "ltr");
  assert.equal(resolveInputDirection({ kind: "code" }), "ltr");
  assert.equal(resolveInputDirection({ kind: "auto", lang: "fr" }), "ltr");
  assert.equal(resolveInputDirection({ kind: "auto", lang: "fr-TN" }), "ltr");
  assert.equal(resolveInputDirection({ kind: "auto", lang: "ar" }), "rtl");
  assert.equal(resolveInputDirection({ kind: "auto", lang: "ar-TN" }), "rtl");
  assert.equal(resolveInputDirection({ type: "email", dir: "rtl" }), "rtl");
  assert.equal(resolveInputDirection({ type: "text" }), undefined);

  const globalsCss = fs.readFileSync(path.join(SRC_DIR, "app/globals.css"), "utf8");
  assert.match(globalsCss, /\.dir-ltr\s*\{[^}]*direction:\s*ltr/);
  assert.match(globalsCss, /\.dir-rtl\s*\{[^}]*direction:\s*rtl/);
  assert.match(globalsCss, /\[data-bidi="code"\]/);
  assert.match(globalsCss, /\[lang\|="ar"\]/);
  assert.match(globalsCss, /\[lang\|="fr"\]/);
});
