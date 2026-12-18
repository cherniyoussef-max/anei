"use client";

import React, { useRef, useEffect, KeyboardEvent, ClipboardEvent, ChangeEvent } from "react";

interface OtpPinInputProps {
  value: string;
  onChange: (value: string) => void;
  onComplete?: (code: string) => void;
  disabled?: boolean;
  hasError?: boolean;
  autoFocus?: boolean;
  id?: string;
  ariaLabel?: string;
  digitLabel?: string;
}

function normalizeOtpDigits(raw: string): string {
  return raw
    .replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, "");
}

export function OtpPinInput({
  value,
  onChange,
  onComplete,
  disabled = false,
  hasError = false,
  autoFocus = true,
  id = "auth-otp-input",
  ariaLabel = "Code de vérification",
  digitLabel = "Chiffre",
}: OtpPinInputProps) {
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  // Array of 6 digits
  const digits = Array.from({ length: 6 }, (_, i) => value[i] || "");

  useEffect(() => {
    if (autoFocus && inputRefs.current[0] && !disabled) {
      inputRefs.current[0].focus();
    }
  }, [autoFocus, disabled]);

  const applyPastedOrMultiDigits = (rawValue: string) => {
    const fullCode = normalizeOtpDigits(rawValue).slice(0, 6);
    if (!fullCode) return false;
    onChange(fullCode);
    const targetIndex = Math.min(fullCode.length - 1, 5);
    inputRefs.current[targetIndex]?.focus();
    if (fullCode.length === 6 && onComplete) {
      onComplete(fullCode);
    }
    return true;
  };

  const handleInputChange = (index: number, e: ChangeEvent<HTMLInputElement>) => {
    const cleanNumbers = normalizeOtpDigits(e.target.value);

    // If multiple characters typed, pasted without clipboard event, or autofilled
    if (cleanNumbers.length > 1) {
      applyPastedOrMultiDigits(cleanNumbers);
      return;
    }

    const cleanChar = cleanNumbers.slice(-1);
    const newDigits = [...digits];
    newDigits[index] = cleanChar;
    const newCode = newDigits.join("").slice(0, 6);
    onChange(newCode);

    if (cleanChar && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }

    if (newCode.length === 6 && onComplete) {
      onComplete(newCode);
    }
  };

  const handleKeyDown = (index: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace") {
      if (!digits[index] && index > 0) {
        e.preventDefault();
        const newDigits = [...digits];
        newDigits[index - 1] = "";
        onChange(newDigits.join(""));
        inputRefs.current[index - 1]?.focus();
      } else if (digits[index]) {
        e.preventDefault();
        const newDigits = [...digits];
        newDigits[index] = "";
        onChange(newDigits.join(""));
      }
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      if (index > 0) inputRefs.current[index - 1]?.focus();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      if (index < 5) inputRefs.current[index + 1]?.focus();
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    applyPastedOrMultiDigits(e.clipboardData.getData("text"));
  };

  const renderBox = (i: number) => {
    const isCurrentActive = digits.slice(0, i).every((d) => d !== "") && digits[i] === "";
    return (
      <input
        key={i}
        id={i === 0 ? id : undefined}
        ref={(el) => {
          inputRefs.current[i] = el;
        }}
        dir="ltr"
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete={i === 0 ? "one-time-code" : "off"}
        value={digits[i]}
        disabled={disabled}
        onChange={(e) => handleInputChange(i, e)}
        onKeyDown={(e) => handleKeyDown(i, e)}
        onPaste={handlePaste}
        onFocus={(e) => e.target.select()}
        aria-label={`${digitLabel} ${i + 1}`}
        className={`w-full min-w-0 h-12 sm:h-14 text-center text-xl sm:text-2xl font-sans font-bold tabular-nums rounded-xl border transition-all shadow-2xs outline-hidden ${
          hasError
            ? "border-red-400 bg-red-50/40 text-red-900 focus:border-red-600 focus:ring-2 focus:ring-red-100"
            : digits[i]
              ? "border-[var(--brand-primary)] bg-white text-[var(--brand-primary)] shadow-xs"
              : isCurrentActive
                ? "border-[var(--brand-primary)] ring-2 ring-[var(--brand-primary)]/15 bg-white text-[var(--brand-primary)]"
                : "border-slate-300 hover:border-slate-400 bg-white text-slate-800"
        }`}
      />
    );
  };

  return (
    <div
      dir="ltr"
      className={`mx-auto grid w-full max-w-[332px] grid-cols-[repeat(3,minmax(0,1fr))_auto_repeat(3,minmax(0,1fr))] items-center gap-1 min-[360px]:gap-1.5 sm:gap-2 transition-transform ${
        hasError ? "animate-shake" : ""
      }`}
      role="group"
      aria-label={ariaLabel}
    >
      {[0, 1, 2].map(renderBox)}
      <div
        className="flex items-center justify-center px-0.5 text-slate-400 select-none font-bold text-base"
        aria-hidden="true"
      >
        •
      </div>
      {[3, 4, 5].map(renderBox)}
    </div>
  );
}
