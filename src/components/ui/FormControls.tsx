import type { InputHTMLAttributes, ReactNode } from "react";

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
