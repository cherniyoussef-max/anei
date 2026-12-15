import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("global and theme input rules exclude checkboxes and radios from text-input sizing and pill frames", async () => {
  const [globalsCss, publicThemeCss, studentDashboardCss] = await Promise.all([
    readFile("src/app/globals.css", "utf8"),
    readFile("src/app/[locale]/(site)/public-theme.css", "utf8"),
    readFile("src/app/[locale]/(learner)/dashboard/student-dashboard.css", "utf8"),
  ]);

  assert.equal(
    globalsCss.includes('input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="hidden"]),select,textarea{border-radius:8px!important'),
    true,
    "globals.css must exclude checkbox/radio from min-height:44px and !important background/radius",
  );
  assert.equal(
    globalsCss.includes('.auth-form input:not([type="checkbox"]):not([type="radio"])'),
    true,
    "globals.css mobile auth rule must exclude checkbox/radio from min-height:48px",
  );
  assert.equal(
    publicThemeCss.includes('input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="hidden"]), select, textarea'),
    true,
    "public-theme.css must exclude checkbox/radio from pill border-radius and text-input background",
  );
  assert.equal(
    studentDashboardCss.includes('.learner-filter-bar input:not([type="checkbox"]):not([type="radio"])'),
    true,
    "student-dashboard.css must exclude checkbox/radio from filter/profile min-height:44px",
  );
});

test("canonical checkbox, radio, and switch controls have unified accessible RTL-safe styles and primitives", async () => {
  const [globalsCss, formControls, completeProfile, reviewStep] = await Promise.all([
    readFile("src/app/globals.css", "utf8"),
    readFile("src/components/ui/FormControls.tsx", "utf8"),
    readFile("src/components/auth/CompleteProfileForm.tsx", "utf8"),
    readFile("src/components/auth/onboarding/ReviewStep.tsx", "utf8"),
  ]);

  assert.equal(globalsCss.includes('input[type="checkbox"]:not(.sr-only):not([role="switch"])'), true);
  assert.equal(globalsCss.includes('input[type="radio"]:not(.sr-only)'), true);
  assert.equal(globalsCss.includes('input[type="checkbox"][role="switch"]'), true);
  assert.equal(globalsCss.includes("border-right: 2px solid #ffffff;"), true, "checkmark must use physical border-right so RTL never mirrors it");
  assert.equal(globalsCss.includes("border-bottom: 2px solid #ffffff;"), true);
  assert.equal(globalsCss.includes("inline-size: 20px;"), true);
  assert.equal(globalsCss.includes("block-size: 20px;"), true);
  assert.equal(globalsCss.includes("outline: 2px solid #1d4ed8;"), true);

  for (const fn of ["CheckboxField", "RadioField", "SwitchField"]) {
    assert.equal(formControls.includes(`export function ${fn}`), true, `FormControls.tsx must export ${fn}`);
  }
  assert.equal(completeProfile.includes("<CheckboxField"), true, "CompleteProfileForm must use CheckboxField");
  assert.equal(reviewStep.includes("<CheckboxField"), true, "onboarding ReviewStep must use CheckboxField");
});

test("navigation flicker and skeleton layout-shift mitigations are in place", async () => {
  const [rootLayout, localeTemplate, globalsCss, publicThemeCss, courseRoomCss, studentDashboardCss] = await Promise.all([
    readFile("src/app/layout.tsx", "utf8"),
    readFile("src/app/[locale]/template.tsx", "utf8"),
    readFile("src/app/globals.css", "utf8"),
    readFile("src/app/[locale]/(site)/public-theme.css", "utf8"),
    readFile("src/app/[locale]/(learner)/apprendre/[slug]/course-room.css", "utf8"),
    readFile("src/app/[locale]/(learner)/dashboard/student-dashboard.css", "utf8"),
  ]);

  assert.equal(rootLayout.includes("adjustFontFallback: true"), true);
  assert.equal(rootLayout.includes('display: "swap"'), true);
  assert.equal(globalsCss.includes('font-family:var(--font-sans)'), true);
  assert.equal(globalsCss.includes('font-family:var(--font-arabic)'), true);
  assert.equal(studentDashboardCss.includes('font-family: var(--font-sans)'), true);

  assert.equal(localeTemplate.includes("page-transition"), false, "LocaleTemplate must not wrap every navigation in an opacity:0 animation");
  assert.equal(globalsCss.includes("pageFadeIn"), false, "pageFadeIn opacity:0 flash must stay removed");

  assert.equal(publicThemeCss.includes("min-height: calc(100dvh - 76px);"), true, "public-route-loading must reserve viewport height so footer does not jump");
  assert.equal(courseRoomCss.includes(".course-room-loading-body"), true, "course-room.css must style CourseRoomLoading skeleton");
});
