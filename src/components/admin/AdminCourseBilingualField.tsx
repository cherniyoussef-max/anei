"use client";

import { useId, useState, type Ref } from "react";
import type { Locale } from "@/types";

export interface AdminCourseBilingualFieldProps {
  locale: Locale;
  nameFr: string;
  nameAr: string;
  labelFr: string;
  labelAr: string;
  type?: "input" | "textarea";
  rows?: number;
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  placeholderFr?: string;
  placeholderAr?: string;
  valueFr?: string;
  valueAr?: string;
  defaultValueFr?: string;
  defaultValueAr?: string;
  onChangeFr?: (value: string) => void;
  onChangeAr?: (value: string) => void;
  errorFr?: string;
  errorAr?: string;
  hintFr?: string;
  hintAr?: string;
  inputRefFr?: Ref<HTMLInputElement & HTMLTextAreaElement>;
  inputRefAr?: Ref<HTMLInputElement & HTMLTextAreaElement>;
  activeMobileLang?: "fr" | "ar";
  onMobileLangChange?: (lang: "fr" | "ar") => void;
}

/**
 * Bilingual FR/AR field pair:
 * - Side by side on desktop (>= 768px)
 * - Clean Français / العربية tab switcher on mobile (< 768px)
 * - Enforces dir="ltr" lang="fr" on every French input and dir="rtl" lang="ar" on every Arabic input
 * - Renders accessible inline field errors under each input
 */
export function AdminCourseBilingualField({
  locale,
  nameFr,
  nameAr,
  labelFr,
  labelAr,
  type = "input",
  rows = 3,
  required = false,
  minLength,
  maxLength,
  placeholderFr,
  placeholderAr,
  valueFr,
  valueAr,
  defaultValueFr,
  defaultValueAr,
  onChangeFr,
  onChangeAr,
  errorFr,
  errorAr,
  hintFr,
  hintAr,
  inputRefFr,
  inputRefAr,
  activeMobileLang,
  onMobileLangChange,
}: AdminCourseBilingualFieldProps) {
  const ar = locale === "ar";
  const baseId = useId();
  const [internalLang, setInternalLang] = useState<"fr" | "ar">(ar ? "ar" : "fr");
  const currentLang = activeMobileLang ?? (errorFr && !errorAr ? "fr" : errorAr && !errorFr ? "ar" : internalLang);

  function selectLang(next: "fr" | "ar") {
    setInternalLang(next);
    onMobileLangChange?.(next);
  }

  const frId = `${baseId}-fr`;
  const arId = `${baseId}-ar`;
  const frErrId = `${baseId}-fr-err`;
  const arErrId = `${baseId}-ar-err`;

  const frMissing = typeof valueFr === "string" ? valueFr.trim().length === 0 : false;
  const arMissing = typeof valueAr === "string" ? valueAr.trim().length === 0 : false;

  return (
    <div className="studio-bilingual-pair" data-bilingual-pair>
      <div className="studio-bilingual-tabs" role="tablist" aria-label={ar ? "اختيار اللغة" : "Langue de saisie"}>
        <button
          type="button"
          role="tab"
          aria-selected={currentLang === "fr"}
          className={`studio-bilingual-tab ${currentLang === "fr" ? "is-active" : ""}`}
          onClick={() => selectLang("fr")}
        >
          <span>Français</span>
          {(errorFr || frMissing) && (
            <span
              className={`studio-lang-dot ${errorFr ? "is-error" : "is-warn"}`}
              aria-hidden="true"
            />
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={currentLang === "ar"}
          className={`studio-bilingual-tab ${currentLang === "ar" ? "is-active" : ""}`}
          onClick={() => selectLang("ar")}
        >
          <span>العربية</span>
          {(errorAr || arMissing) && (
            <span
              className={`studio-lang-dot ${errorAr ? "is-error" : "is-warn"}`}
              aria-hidden="true"
            />
          )}
        </button>
      </div>

      <div className="studio-bilingual-grid">
        <div className={`studio-bilingual-pane ${currentLang !== "fr" ? "is-hidden-mobile" : ""}`}>
          <label htmlFor={frId} className="studio-field-label">
            <span>{labelFr}</span>
            <span className="studio-lang-chip" dir="ltr">FR</span>
          </label>
          {type === "textarea" ? (
            <textarea
              ref={inputRefFr as Ref<HTMLTextAreaElement>}
              id={frId}
              name={nameFr}
              lang="fr"
              dir="ltr"
              rows={rows}
              required={required}
              minLength={minLength}
              maxLength={maxLength}
              placeholder={placeholderFr}
              value={valueFr}
              defaultValue={valueFr === undefined ? defaultValueFr : undefined}
              onChange={onChangeFr ? (e) => onChangeFr(e.target.value) : undefined}
              aria-invalid={Boolean(errorFr) || undefined}
              aria-describedby={errorFr ? frErrId : undefined}
              className={errorFr ? "studio-input is-invalid" : "studio-input"}
            />
          ) : (
            <input
              ref={inputRefFr as Ref<HTMLInputElement>}
              id={frId}
              name={nameFr}
              lang="fr"
              dir="ltr"
              required={required}
              minLength={minLength}
              maxLength={maxLength}
              placeholder={placeholderFr}
              value={valueFr}
              defaultValue={valueFr === undefined ? defaultValueFr : undefined}
              onChange={onChangeFr ? (e) => onChangeFr(e.target.value) : undefined}
              aria-invalid={Boolean(errorFr) || undefined}
              aria-describedby={errorFr ? frErrId : undefined}
              className={errorFr ? "studio-input is-invalid" : "studio-input"}
            />
          )}
          {hintFr && !errorFr ? <small className="studio-field-hint">{hintFr}</small> : null}
          {errorFr ? (
            <p id={frErrId} role="alert" className="studio-field-error">
              {errorFr}
            </p>
          ) : null}
        </div>

        <div className={`studio-bilingual-pane ${currentLang !== "ar" ? "is-hidden-mobile" : ""}`}>
          <label htmlFor={arId} className="studio-field-label">
            <span>{labelAr}</span>
            <span className="studio-lang-chip" dir="ltr">AR</span>
          </label>
          {type === "textarea" ? (
            <textarea
              ref={inputRefAr as Ref<HTMLTextAreaElement>}
              id={arId}
              name={nameAr}
              lang="ar"
              dir="rtl"
              rows={rows}
              required={required}
              minLength={minLength}
              maxLength={maxLength}
              placeholder={placeholderAr}
              value={valueAr}
              defaultValue={valueAr === undefined ? defaultValueAr : undefined}
              onChange={onChangeAr ? (e) => onChangeAr(e.target.value) : undefined}
              aria-invalid={Boolean(errorAr) || undefined}
              aria-describedby={errorAr ? arErrId : undefined}
              className={errorAr ? "studio-input is-invalid" : "studio-input"}
            />
          ) : (
            <input
              ref={inputRefAr as Ref<HTMLInputElement>}
              id={arId}
              name={nameAr}
              lang="ar"
              dir="rtl"
              required={required}
              minLength={minLength}
              maxLength={maxLength}
              placeholder={placeholderAr}
              value={valueAr}
              defaultValue={valueAr === undefined ? defaultValueAr : undefined}
              onChange={onChangeAr ? (e) => onChangeAr(e.target.value) : undefined}
              aria-invalid={Boolean(errorAr) || undefined}
              aria-describedby={errorAr ? arErrId : undefined}
              className={errorAr ? "studio-input is-invalid" : "studio-input"}
            />
          )}
          {hintAr && !errorAr ? <small className="studio-field-hint">{hintAr}</small> : null}
          {errorAr ? (
            <p id={arErrId} role="alert" className="studio-field-error">
              {errorAr}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
