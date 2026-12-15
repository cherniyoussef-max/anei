const HTML_ENTITY_REGEX = /&(?:[a-z][a-z0-9]{1,31}|#\d{1,7}|#x[0-9a-f]{1,6});/gi;
const CONTROL_CHAR_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function isTagOpenerChar(ch: string | undefined): boolean {
  if (!ch) return false;
  return /[a-zA-Z!/?<]/.test(ch);
}

/**
 * Strips HTML markup (including nested multi-character constructs like
 * `<scr<script>ipt>`) and unsafe ASCII control characters without corrupting
 * normal plain text, mathematical angle brackets (`a < b`), quotes,
 * apostrophes, ampersands, newlines, or Arabic/French Unicode.
 */
function stripHtmlTagsDeterministic(input: string): string {
  let out = "";
  let tagDepth = 0;
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];

    if (tagDepth > 0) {
      if (quote) {
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === "<" && isTagOpenerChar(input[i + 1])) {
        tagDepth += 1;
        continue;
      }
      if (ch === ">") {
        tagDepth -= 1;
        continue;
      }
      continue;
    }

    if (ch === "<" && isTagOpenerChar(input[i + 1])) {
      tagDepth = 1;
      quote = null;
      continue;
    }

    out += ch;
  }

  return out;
}

export function sanitizePlainText(
  text: string,
  options?: { stripEntities?: boolean; collapseSpaces?: boolean },
): string {
  if (!text) return "";

  let current = stripHtmlTagsDeterministic(text).replace(CONTROL_CHAR_REGEX, "");

  if (options?.stripEntities) {
    let previous: string;
    do {
      previous = current;
      current = current.replace(HTML_ENTITY_REGEX, " ");
    } while (current !== previous);
  }

  if (options?.collapseSpaces) {
    current = current.replace(/\s+/g, " ");
  }

  return current.trim();
}
