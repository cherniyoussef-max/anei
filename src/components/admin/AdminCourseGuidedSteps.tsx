"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, ChevronDown, CircleAlert } from "lucide-react";
import type { Locale } from "@/types";

import type { StudioSection } from "./AdminCourseStudioUtils";

export type GuidedStepId = StudioSection | "preview";

export interface GuidedStepItem {
  id: GuidedStepId;
  label: string;
  status: "done" | "missing" | "optional";
  statusText: string;
  href: string;
}

export function AdminCourseGuidedSteps({
  locale,
  currentStep,
  steps,
}: {
  locale: Locale;
  currentStep: GuidedStepId;
  steps: GuidedStepItem[];
}) {
  const ar = locale === "ar";
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const currentIndex = Math.max(0, steps.findIndex((s) => s.id === currentStep));
  const activeStep = steps[currentIndex] ?? steps[0];

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setOpen(false); containerRef.current?.querySelector("button")?.focus(); }
    };
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="studio-step-rail">
      <nav
        className="studio-steps-desktop"
        aria-label={ar ? "مراحل إنشاء الدورة" : "Étapes de création du cours"}
      >
        {steps.map((step, index) => {
          const isCurrent = step.id === currentStep;
          return (
            <Link
              key={step.id}
              href={step.href} prefetch={false}
              aria-current={isCurrent ? "step" : undefined}
              className={`studio-step-item is-${step.status} ${isCurrent ? "is-current" : ""}`}
            >
              <span className="studio-step-badge" aria-hidden="true">
                {step.status === "done" && !isCurrent ? (
                  <Check className="h-3.5 w-3.5" />
                ) : step.status === "missing" && !isCurrent ? (
                  <CircleAlert className="h-3.5 w-3.5" />
                ) : (
                  index + 1
                )}
              </span>
              <span className="studio-step-meta">
                <span className="studio-step-title">{step.label}</span>
                <span className="studio-step-status">{step.statusText}</span>
              </span>
            </Link>
          );
        })}
      </nav>

      <div className="studio-steps-mobile">
        <button
          type="button"
          className="studio-steps-mobile-trigger"
          aria-expanded={open}
          aria-controls={open ? "studio-mobile-menu" : undefined}
          onClick={() => setOpen((prev) => !prev)}
        >
          <span className="flex items-center gap-2 min-w-0">
            <span className="studio-step-badge" style={{ background: "#2559d6", color: "#fff" }}>
              {currentIndex + 1}
            </span>
            <span className="truncate">
              {ar
                ? `الخطوة ${currentIndex + 1} من ${steps.length} · ${activeStep.label}`
                : `Étape ${currentIndex + 1} sur ${steps.length} · ${activeStep.label}`}
            </span>
          </span>
          <ChevronDown
            className={`h-4 w-4 text-slate-500 flex-none transition-transform ${open ? "rotate-180" : ""}`}
            aria-hidden="true"
          />
        </button>

        {open ? (
          <nav
            id="studio-mobile-menu" className="studio-steps-mobile-menu"
            aria-label={ar ? "قائمة المراحل" : "Menu des étapes"}
          >
            {steps.map((step, index) => {
              const isCurrent = step.id === currentStep;
              return (
                <Link
                  key={step.id}
                  href={step.href} prefetch={false}
                  aria-current={isCurrent ? "step" : undefined}
                  onClick={() => setOpen(false)}
                  className={`studio-step-item is-${step.status} ${isCurrent ? "is-current" : ""}`}
                >
                  <span className="studio-step-badge" aria-hidden="true">
                    {step.status === "done" && !isCurrent ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      index + 1
                    )}
                  </span>
                  <span className="studio-step-meta">
                    <span className="studio-step-title">{step.label}</span>
                    <span className="studio-step-status">{step.statusText}</span>
                  </span>
                </Link>
              );
            })}
          </nav>
        ) : null}
      </div>
    </div>
  );
}

export function AdminCourseNextStepBar({
  locale,
  nextStep,
  previousStep,
}: {
  locale: Locale;
  nextStep?: GuidedStepItem;
  previousStep?: GuidedStepItem;
}) {
  const ar = locale === "ar";
  if (!nextStep && !previousStep) return null;
  return (
    <div className="studio-next-step-bar">
      {previousStep ? (
        <Link className="btn btn-ghost min-h-11" href={previousStep.href}>
          {ar ? `السابق: ${previousStep.label}` : `Précédent : ${previousStep.label}`}
        </Link>
      ) : (
        <span />
      )}
      {nextStep ? (
        <Link className="btn btn-primary min-h-11 inline-flex items-center gap-2" href={nextStep.href}>
          <span>{ar ? `الخطوة التالية: ${nextStep.label}` : `Étape suivante : ${nextStep.label}`}</span>
          <ArrowRight className="h-4 w-4 rtl:-scale-x-100" aria-hidden="true" />
        </Link>
      ) : null}
    </div>
  );
}
