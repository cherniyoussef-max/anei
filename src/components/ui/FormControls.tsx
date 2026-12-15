import type { InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from "react";

export type InputBidiKind = "auto" | "code";

/**
 * Resolves the `dir` attribute for text inputs and textareas:
 * - explicit `dir` always wins
 * - `email`, `tel`, `url`, `number`, and `code` fields are always `"ltr"`
 * - fields with `lang="fr"` or `lang="en"` resolve to `"ltr"`
 * - fields with `lang="ar"` resolve to `"rtl"`
 */
export function resolveInputDirection({
  type,
  lang,
  kind = "auto",
  dir,
}: {
  type?: string;
  lang?: string;
  kind?: InputBidiKind;
  dir?: string;
}): "ltr" | "rtl" | undefined {
  if (dir === "ltr" || dir === "rtl") return dir;
  if (
    kind === "code" ||
    type === "email" ||
    type === "tel" ||
    type === "url" ||
    type === "number"
  ) {
    return "ltr";
  }
  const normalizedLang = lang?.toLowerCase();
  if (normalizedLang?.startsWith("fr") || normalizedLang?.startsWith("en")) return "ltr";
  if (normalizedLang?.startsWith("ar")) return "rtl";
  return undefined;
}

interface TextInputProps extends InputHTMLAttributes<HTMLInputElement> {
  kind?: InputBidiKind;
}

/**
 * Shared input primitive enforcing ANEI bidirectionality rules via prop/type/lang.
 */
export function TextInput({ kind = "auto", type = "text", lang, dir, ...props }: TextInputProps) {
  const resolvedDir = resolveInputDirection({ type, lang, kind, dir });
  return (
    <input
      type={type}
      lang={lang}
      dir={resolvedDir}
      data-bidi={kind === "code" ? "code" : undefined}
      {...props}
    />
  );
}

interface TextAreaFieldProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  kind?: InputBidiKind;
}

/**
 * Shared textarea primitive setting its own direction when `lang="fr"|"ar"` or `kind="code"` is passed.
 */
export function TextAreaField({ kind = "auto", lang, dir, ...props }: TextAreaFieldProps) {
  const resolvedDir = resolveInputDirection({ lang, kind, dir });
  return (
    <textarea
      lang={lang}
      dir={resolvedDir}
      data-bidi={kind === "code" ? "code" : undefined}
      {...props}
    />
  );
}

interface ChoiceFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "children"> {
  label: ReactNode;
  description?: ReactNode;
  error?: string;
  containerClassName?: string;
}

/**
 * Accessible checkbox control with clickable label, 20px control geometry,
 * visible :focus-visible ring, and 3:1+ border contrast.
 */
export function CheckboxField({
  label,
  description,
  error,
  className = "",
  containerClassName = "",
  id,
  ...props
}: ChoiceFieldProps) {
  const errorId = error && id ? `${id}-error` : undefined;
  return (
    <div className={`anei-choice-block ${containerClassName}`.trim()}>
      <label className="anei-choice-label" htmlFor={id}>
        <input
          id={id}
          type="checkbox"
          className={`anei-checkbox ${className}`.trim()}
          aria-invalid={error ? true : undefined}
          aria-describedby={errorId ?? props["aria-describedby"]}
          {...props}
        />
        <span className="anei-choice-copy">
          <span className="anei-choice-text">{label}</span>
          {description ? <span className="anei-choice-description">{description}</span> : null}
        </span>
      </label>
      {error ? (
        <p id={errorId} className="anei-choice-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Accessible radio control sharing the canonical ANEI choice geometry and focus ring.
 */
export function RadioField({
  label,
  description,
  error,
  className = "",
  containerClassName = "",
  id,
  ...props
}: ChoiceFieldProps) {
  const errorId = error && id ? `${id}-error` : undefined;
  return (
    <div className={`anei-choice-block ${containerClassName}`.trim()}>
      <label className="anei-choice-label" htmlFor={id}>
        <input
          id={id}
          type="radio"
          className={`anei-radio ${className}`.trim()}
          aria-describedby={errorId ?? props["aria-describedby"]}
          {...props}
        />
        <span className="anei-choice-copy">
          <span className="anei-choice-text">{label}</span>
          {description ? <span className="anei-choice-description">{description}</span> : null}
        </span>
      </label>
      {error ? (
        <p id={errorId} className="anei-choice-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Accessible switch control backed by a native checkbox with role="switch"
 * so keyboard toggle, form submission, label click, and RTL mirroring work natively.
 */
export function SwitchField({
  label,
  description,
  error,
  className = "",
  containerClassName = "",
  id,
  ...props
}: ChoiceFieldProps) {
  const errorId = error && id ? `${id}-error` : undefined;
  return (
    <div className={`anei-choice-block ${containerClassName}`.trim()}>
      <label className="anei-choice-label anei-switch-label" htmlFor={id}>
        <input
          id={id}
          type="checkbox"
          role="switch"
          className={`anei-switch ${className}`.trim()}
          aria-invalid={error ? true : undefined}
          aria-describedby={errorId ?? props["aria-describedby"]}
          {...props}
        />
        <span className="anei-choice-copy">
          <span className="anei-choice-text">{label}</span>
          {description ? <span className="anei-choice-description">{description}</span> : null}
        </span>
      </label>
      {error ? (
        <p id={errorId} className="anei-choice-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
