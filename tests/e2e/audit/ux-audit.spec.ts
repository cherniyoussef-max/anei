import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { createIsolatedUser, signInWithIsolatedUser } from "../fixtures/isolated-auth";

const OUT = process.env.ANEI_AUDIT_DIR?.trim() || "test-results/journeys-report/audit";
const CAPTURE_SHOTS = Boolean(process.env.ANEI_AUDIT_DIR?.trim());
const COURSE_SLUG = "trouble-spectre-autisme-accompagnement-scolaire";

type SpaceName =
  | "PUBLIC"
  | "STUDENT"
  | "TEACHER"
  | "AVS"
  | "PARENT"
  | "SPECIALIST"
  | "ORGANIZATION"
  | "ADMIN";

type SpaceConfig = {
  space: SpaceName;
  template: string;
  password: string;
  personaOverride?: {
    persona: "STUDENT" | "TEACHER" | "PARENT" | "AVS" | "SPECIALIST" | "ORGANIZATION";
    status: "ACTIVE";
  };
  pages: string[];
};

const SPACES: SpaceConfig[] = [
  {
    space: "PUBLIC",
    template: "",
    password: "",
    pages: [
      "/",
      "/formations",
      `/formations/${COURSE_SLUG}`,
      "/avs",
      "/specialistes",
      "/bibliotheque",
      "/webinaires",
      "/actualites",
      "/contact",
      "/recherche",
      "/connexion",
      "/inscription",
      "/accessibilite",
      "/plan-du-site",
      "/conditions",
      "/confidentialite",
    ],
  },
  {
    space: "STUDENT",
    template: "learner@anei.local",
    password: "DemoLearner!2026",
    personaOverride: { persona: "STUDENT", status: "ACTIVE" },
    pages: [
      "/dashboard",
      "/dashboard/parcours",
      "/dashboard/formations",
      "/learning/live",
      "/dashboard/ressources",
      "/dashboard/certificats",
      "/candidature",
      "/dashboard/cv-public",
      "/dashboard/profil",
      "/dashboard/notifications",
      `/apprendre/${COURSE_SLUG}`,
    ],
  },
  {
    space: "TEACHER",
    template: "teacher@anei.local",
    password: "DemoProf!!2026Tunisie",
    personaOverride: { persona: "TEACHER", status: "ACTIVE" },
    pages: [
      "/teacher",
      "/teacher/cohortes",
      "/teacher/classe-inclusive",
      "/teacher/assistant",
      "/teacher/profil",
    ],
  },
  {
    space: "AVS",
    template: "avs@anei.local",
    password: "DemoAvs!2026Tunisie",
    personaOverride: { persona: "AVS", status: "ACTIVE" },
    pages: [
      "/avs/espace",
      "/avs/espace/disponibilites",
      "/avs/espace/cv-public",
      "/avs/espace/profil",
    ],
  },
  {
    space: "PARENT",
    template: "parent@anei.local",
    password: "DemoParent!!2026",
    personaOverride: { persona: "PARENT", status: "ACTIVE" },
    pages: [
      "/parent",
      "/parent/enfants",
      "/parent/specialistes",
      "/mes-rendez-vous",
      "/parent/formations",
      "/parent/bibliotheque",
      "/parent/messages",
      "/parent/profil",
    ],
  },
  {
    space: "SPECIALIST",
    template: "specialist@anei.local",
    password: "DemoSpec!!2026Tunisie",
    personaOverride: { persona: "SPECIALIST", status: "ACTIVE" },
    pages: [
      "/specialist",
      "/specialist/patients",
      "/specialist/demandes",
      "/specialist/consultations",
      "/specialist/disponibilites",
      "/specialist/interventions",
      "/specialist/messages",
      "/specialist/cv-public",
      "/specialist/profil",
    ],
  },
  {
    space: "ORGANIZATION",
    template: "organization@anei.local",
    password: "DemoInst!!2026Tunisie",
    personaOverride: { persona: "ORGANIZATION", status: "ACTIVE" },
    pages: ["/organization", "/organization/partenariat", "/organization/profil"],
  },
  {
    space: "ADMIN",
    template: "admin@anei.local",
    password: "DemoAdmin!!2026",
    pages: [
      "/admin",
      "/admin/analytics",
      "/admin/users",
      "/admin/courses",
      "/admin/courses/editor",
      "/admin/tracks",
      "/admin/enrollments",
      "/admin/assessments",
      "/admin/certificates",
      "/admin/live",
      "/admin/disponibilites",
      "/admin/resources",
      "/admin/orders",
      "/admin/payments",
      "/admin/contacts",
      "/admin/news",
      "/admin/institutions",
      "/admin/verification",
      "/admin/avs",
      "/admin/care",
      "/admin/approvals",
      "/admin/team",
      "/admin/system",
      "/admin/audit",
    ],
  },
];

const VIEWPORTS = [
  { name: "375", width: 375, height: 812 },
  { name: "1440", width: 1440, height: 900 },
];

const LANDSCAPE_VIEWPORT = { name: "812x375", width: 812, height: 375 };

type PageMetrics = {
  overflowX: boolean;
  scrollWidth: number;
  innerWidth: number;
  dir: string;
  h1: string | null;
  offscreen: string[];
  smallTargets: string[];
  brokenImages: string[];
};

export type AuditRecord = {
  space: SpaceName;
  slug: string;
  route: string;
  locale: "fr" | "ar";
  viewport: string;
  url: string;
  finalUrl: string;
  httpStatus: number | null;
  httpErrors: Array<{ url: string; status: number }>;
  consoleErrors: string[];
  screenshot: string;
  fullScreenshot: string;
} & PageMetrics;

async function collectPageMetrics(page: Page): Promise<PageMetrics> {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const sw = document.documentElement.scrollWidth;

    const isVisuallyHiddenSkipOrSrOnly = (el: Element): boolean => {
      if (el.classList.contains("sr-only") || el.classList.contains("skip-link") || el.closest(".sr-only")) {
        return true;
      }
      const s = getComputedStyle(el);
      if (s.clip === "rect(0px, 0px, 0px, 0px)" || s.clipPath === "inset(50%)") {
        return true;
      }
      const r = el.getBoundingClientRect();
      if (r.width <= 2 && r.height <= 2) return true;
      // Skip link parked offscreen prior to focus
      if (el.tagName === "A") {
        const href = el.getAttribute("href") || "";
        const cls = el.className || "";
        if (
          href.startsWith("#") &&
          (/skip|evitement|main-content/i.test(cls) || /aller au contenu|skip|تخطي/i.test(el.textContent || "")) &&
          (r.top < 0 || r.left < -100 || r.right <= 0)
        ) {
          return true;
        }
      }
      return false;
    };

    const isVisibleAndInteractive = (el: Element): boolean => {
      if (isVisuallyHiddenSkipOrSrOnly(el)) return false;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return false;
      let cur: Element | null = el;
      while (cur && cur !== document.documentElement) {
        if (cur.hasAttribute("inert") || cur.getAttribute("aria-hidden") === "true") return false;
        if (cur.tagName === "DIALOG" && !(cur as HTMLDialogElement).open) return false;
        const s = getComputedStyle(cur);
        if (
          s.visibility === "hidden" ||
          s.display === "none" ||
          Number(s.opacity) <= 0.05 ||
          s.pointerEvents === "none"
        ) {
          return false;
        }
        const cr = cur.getBoundingClientRect();
        if ((s.overflow === "hidden" || s.overflowX === "hidden") && (cr.width <= 1 || cr.height <= 1)) {
          return false;
        }
        // Closed off-canvas menu/drawer translated out of viewport
        if (
          (s.position === "fixed" || s.position === "absolute") &&
          (cr.right <= 0 || cr.left >= vw) &&
          (cur.getAttribute("aria-expanded") === "false" ||
            cur.matches("nav, aside, dialog, [role='menu'], [role='dialog']"))
        ) {
          return false;
        }
        cur = cur.parentElement;
      }
      return true;
    };

    const isInsideHorizontalScrollContainer = (el: Element): boolean => {
      let cur: Element | null = el.parentElement;
      while (cur && cur !== document.documentElement) {
        const s = getComputedStyle(cur);
        if ((s.overflowX === "auto" || s.overflowX === "scroll") && cur.scrollWidth > cur.clientWidth + 2) {
          return true;
        }
        cur = cur.parentElement;
      }
      return false;
    };

    const labelOf = (el: Element) =>
      `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${el.getAttribute("data-testid") ? `[${el.getAttribute("data-testid")}]` : ""} "${(el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40)}"`;

    const interactive = Array.from(
      document.querySelectorAll("a[href],button,[role=button],input,select,textarea,[role=tab],[role=switch]"),
    ).filter(isVisibleAndInteractive);

    const offscreen = interactive
      .filter((el) => !isInsideHorizontalScrollContainer(el))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.right > vw + 2 || r.left < -2;
      })
      .slice(0, 10)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return `${labelOf(el)} [${Math.round(r.left)}..${Math.round(r.right)} / vw=${vw}]`;
      });

    const smallTargets = interactive
      .filter((el) => {
        if (el.tagName === "INPUT") {
          const type = (el as HTMLInputElement).type;
          if ((type === "checkbox" || type === "radio") && el.closest("label")) {
            const lr = el.closest("label")!.getBoundingClientRect();
            return lr.width < 44 || lr.height < 44;
          }
        }
        // Skip inline prose links inside paragraphs/list prose
        if (el.tagName === "A" && el.closest("p")) {
          return false;
        }
        const r = el.getBoundingClientRect();
        return r.width < 44 || r.height < 44;
      })
      .slice(0, 15)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return `${labelOf(el)} ${Math.round(r.width)}x${Math.round(r.height)}`;
      });

    const brokenImages = Array.from(document.images)
      .filter((img) => {
        if (!img.complete || img.naturalWidth !== 0) return false;
        const r = img.getBoundingClientRect();
        const s = getComputedStyle(img);
        return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
      })
      .map((img) => img.getAttribute("src")?.slice(0, 80) || "img");

    return {
      overflowX: sw > vw + 1,
      scrollWidth: sw,
      innerWidth: vw,
      dir: document.documentElement.dir || "",
      h1: document.querySelector("h1")?.textContent?.trim().slice(0, 80) ?? null,
      offscreen,
      smallTargets,
      brokenImages,
    };
  });
}

const AUDIT_SPACE_FILTER = new Set(
  (process.env.ANEI_AUDIT_SPACES ?? "")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean),
);
const SELECTED_SPACES =
  AUDIT_SPACE_FILTER.size > 0
    ? SPACES.filter((cfg) => AUDIT_SPACE_FILTER.has(cfg.space))
    : SPACES;

for (const spaceCfg of SELECTED_SPACES) {
  test(`UX Audit [${spaceCfg.space}] FR & AR across 375/1440 (+ landscape player)`, async ({
    browser,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "UX audit runs in desktop chromium context with explicit viewport sizes.");
    test.setTimeout(900_000);

    if (CAPTURE_SHOTS) {
      fs.mkdirSync(path.join(OUT, "shots"), { recursive: true });
    }

    const isoUser =
      spaceCfg.space === "PUBLIC"
        ? null
        : await createIsolatedUser({
            templateEmail: spaceCfg.template,
            prefix: `ux-audit-${spaceCfg.space.toLowerCase()}`,
            copyEnrollments: spaceCfg.space === "STUDENT",
            enrollSlugs: spaceCfg.space === "STUDENT" ? [COURSE_SLUG] : undefined,
            personaOverride: spaceCfg.personaOverride,
          });

    const records: AuditRecord[] = [];
    const hardFailures: string[] = [];

    try {
      for (const vp of VIEWPORTS) {
        const context = await browser.newContext({
          viewport: { width: vp.width, height: vp.height },
          hasTouch: vp.width < 768,
          isMobile: vp.width < 768,
        });
        const page = await context.newPage();

        const consoleErrors: string[] = [];
        const httpErrors: Array<{ url: string; status: number }> = [];

        page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message.slice(0, 180)}`));
        page.on("console", (m) => {
          if (m.type() === "error") {
            consoleErrors.push(m.text().slice(0, 180));
          }
        });
        page.on("response", (res) => {
          if (res.status() >= 400) {
            const url = res.url();
            if (!url.endsWith("/favicon.ico")) {
              httpErrors.push({ url: url.replace(/^https?:\/\/[^/]+/, ""), status: res.status() });
            }
          }
        });

        try {
          if (isoUser) {
            await signInWithIsolatedUser(page, isoUser, spaceCfg.password, { locale: "fr" });
          }

          for (const locale of ["fr", "ar"] as const) {
            for (const route of spaceCfg.pages) {
              const viewportsForRoute =
                spaceCfg.space === "STUDENT" &&
                route.startsWith("/apprendre/") &&
                vp.name === "375"
                  ? [vp, LANDSCAPE_VIEWPORT]
                  : [vp];

              for (const activeVp of viewportsForRoute) {
                if (activeVp.name !== vp.name) {
                  await page.setViewportSize({ width: activeVp.width, height: activeVp.height });
                } else {
                  await page.setViewportSize({ width: vp.width, height: vp.height });
                }

                consoleErrors.length = 0;
                httpErrors.length = 0;

                const url = `/${locale}${route === "/" ? "" : route}`;
                const resp = await page.goto(url, { waitUntil: "load", timeout: 30_000 }).catch(() => null);

                let metrics: PageMetrics | undefined;
                for (let attempt = 0; attempt < 4; attempt += 1) {
                  try {
                    await page.waitForLoadState("load", { timeout: 10_000 }).catch(() => undefined);
                    await page
                      .locator("main, [role='main'], h1")
                      .first()
                      .waitFor({ state: "visible", timeout: 5_000 })
                      .catch(() => undefined);
                    await page.evaluate(async () => {
                      if (document.fonts) {
                        await document.fonts.ready;
                      }
                      await new Promise<void>((resolve) =>
                        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                      );
                    });
                    metrics = await collectPageMetrics(page);
                    break;
                  } catch (error) {
                    const msg = error instanceof Error ? error.message : String(error);
                    if (!msg.includes("Execution context was destroyed") || attempt === 3) {
                      throw error;
                    }
                  }
                }
                if (!metrics) {
                  throw new Error(`Failed to collect metrics for ${url} @ ${activeVp.name}`);
                }

                const routeSlug = route.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "home";
                const slug = `${spaceCfg.space}_${locale}_${activeVp.name}_${routeSlug}`;
                const shotRel = CAPTURE_SHOTS ? path.join("shots", `${slug}.png`) : "";
                const fullShotRel = CAPTURE_SHOTS ? path.join("shots", `${slug}_full.png`) : "";

                if (CAPTURE_SHOTS) {
                  await page.screenshot({ path: path.join(OUT, shotRel) }).catch(() => undefined);
                  await page.screenshot({ path: path.join(OUT, fullShotRel), fullPage: true }).catch(() => undefined);
                }

                const httpStatus = resp?.status() ?? null;
                const filteredConsole = [...new Set(consoleErrors)].filter(
                  (msg) =>
                    !msg.includes("Applying inline style violates the following Content Security Policy") &&
                    !msg.includes("A tree hydrated but some attributes of the server rendered HTML didn't match"),
                );
                const uniqueHttpErrors = httpErrors.filter(
                  (item, idx, arr) => arr.findIndex((x) => x.url === item.url && x.status === item.status) === idx,
                );

                const rec: AuditRecord = {
                  space: spaceCfg.space,
                  slug,
                  route,
                  locale,
                  viewport: activeVp.name,
                  url,
                  finalUrl: page.url().replace(/^https?:\/\/[^/]+/, ""),
                  httpStatus,
                  httpErrors: uniqueHttpErrors,
                  consoleErrors: filteredConsole,
                  screenshot: shotRel,
                  fullScreenshot: fullShotRel,
                  ...metrics,
                };
                records.push(rec);

                if (metrics.overflowX) {
                  hardFailures.push(
                    `[${spaceCfg.space}] OVERFLOW ${url} @ ${activeVp.name}: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
                  );
                }
                if (metrics.offscreen.length > 0) {
                  hardFailures.push(
                    `[${spaceCfg.space}] OFFSCREEN ${url} @ ${activeVp.name}: ${metrics.offscreen.join("; ")}`,
                  );
                }
                if (filteredConsole.length > 0) {
                  hardFailures.push(
                    `[${spaceCfg.space}] CONSOLE_ERROR ${url} @ ${activeVp.name}: ${filteredConsole.join("; ")}`,
                  );
                }
                if ((httpStatus !== null && httpStatus >= 400) || uniqueHttpErrors.length > 0) {
                  hardFailures.push(
                    `[${spaceCfg.space}] HTTP_ERROR ${url} @ ${activeVp.name}: status=${httpStatus}, subrequests=${JSON.stringify(uniqueHttpErrors)}`,
                  );
                }
              }
            }
          }
        } finally {
          await context.close();
        }
      }
    } finally {
      fs.mkdirSync(OUT, { recursive: true });
      fs.writeFileSync(path.join(OUT, `${spaceCfg.space}.json`), JSON.stringify(records, null, 2));
      await isoUser?.cleanup();
    }

    expect(
      hardFailures,
      `UX audit hard failures in ${spaceCfg.space} (${hardFailures.length}):\n${hardFailures.join("\n")}`,
    ).toEqual([]);
  });
}
