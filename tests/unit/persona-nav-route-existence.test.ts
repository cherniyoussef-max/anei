/**
 * Route-existence contract: every href rendered by a persona portal's
 * navigation (PersonaShell `items` + `profileHref`) must resolve to a
 * real page.tsx. This is a static-source check (mirrors
 * persona-route-contracts.test.ts) so it never needs a running server or
 * database, and it's what should catch the next "/parent/enfants -> 404"
 * regression before it reaches staging.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

import {
  PERSONA_NAV_DESCRIPTORS,
  personas,
} from "../../src/modules/personas/domain/permissions";
import { SPACE_NAV_DESCRIPTORS } from "../../src/modules/personas/domain/navigation";

const portalLayoutFiles: Array<{ file: string; persona: (typeof personas)[number] }> = [
  { file: "src/app/[locale]/(site)/teacher/layout.tsx", persona: "TEACHER" },
  { file: "src/app/[locale]/(site)/parent/layout.tsx", persona: "PARENT" },
  { file: "src/app/[locale]/(site)/specialist/layout.tsx", persona: "SPECIALIST" },
  { file: "src/app/[locale]/(site)/organization/layout.tsx", persona: "ORGANIZATION" },
  { file: "src/app/[locale]/(site)/avs/espace/layout.tsx", persona: "AVS" },
];

const PROFILE_HREF_PATTERN = /profileHref:\s*`\/\$\{locale\}([a-z0-9/-]*)`/;

function routeToPageFile(route: string): string {
  const cleanRoute = route.split("?")[0]?.split("#")[0] ?? route;
  const segments = cleanRoute.split("/").filter(Boolean);
  if (cleanRoute.startsWith("/dashboard") || cleanRoute.startsWith("/learning") || cleanRoute === "/candidature") {
    return `src/app/[locale]/(learner)/${segments.join("/")}/page.tsx`;
  }
  return `src/app/[locale]/(site)/${segments.join("/")}/page.tsx`;
}

test("every persona nav descriptor in permissions.ts and navigation.ts resolves to a real page.tsx", () => {
  for (const persona of personas) {
    const descriptors = PERSONA_NAV_DESCRIPTORS[persona];
    assert.ok(descriptors.length > 0, `${persona} must declare at least one nav descriptor`);
    for (const item of descriptors) {
      const pageFile = routeToPageFile(item.path);
      assert.ok(existsSync(pageFile), `${persona} nav descriptor links to "${item.path}" but ${pageFile} does not exist`);
    }

    const spaceDescriptors = SPACE_NAV_DESCRIPTORS[persona];
    assert.ok(spaceDescriptors.length > 0, `${persona} must declare at least one AppShell nav descriptor`);
    for (const item of spaceDescriptors) {
      const pageFile = routeToPageFile(item.path);
      assert.ok(existsSync(pageFile), `${persona} AppShell descriptor links to "${item.path}" but ${pageFile} does not exist`);
    }
  }
});

test("every persona portal layout renders unified AppShell via buildSpaceShellContext", async () => {
  for (const { file, persona } of portalLayoutFiles) {
    const source = await readFile(file, "utf8");
    assert.equal(source.includes("<AppShell"), true, `${file} must render <AppShell>`);
    assert.equal(
      source.includes("buildSpaceShellContext") && source.includes(`persona: "${persona}"`),
      true,
      `${file} must derive nav items from buildSpaceShellContext for persona "${persona}"`,
    );
  }
});

test("every persona portal's profileHref resolves to a real page.tsx", async () => {
  for (const { file } of portalLayoutFiles) {
    const source = await readFile(file, "utf8");
    if (file.endsWith("organization/layout.tsx")) {
      assert.equal(
        source.includes("profileHref") && source.includes("requireOrganizationAccess(locale)"),
        true,
        `${file} must pass server-resolved reachable profileHref from requireOrganizationAccess(locale)`,
      );
      continue;
    }
    const match = source.match(PROFILE_HREF_PATTERN);
    assert.ok(match, `${file} must pass an explicit profileHref in buildSpaceShellContext`);
    const pageFile = routeToPageFile(match![1]);
    assert.ok(existsSync(pageFile), `${file} profileHref "${match![1]}" but ${pageFile} does not exist`);
  }
});

test("AppShell and PersonaShell never fall back implicitly to /dashboard/profil when profileHref is omitted", async () => {
  const [appShellSource, personaShellSource] = await Promise.all([
    readFile("src/components/shell/AppShell.tsx", "utf8"),
    readFile("src/modules/personas/components/PersonaShell.tsx", "utf8"),
  ]);
  assert.equal(appShellSource.includes("profileHref?: string"), true);
  assert.equal(appShellSource.includes("/dashboard/profil"), false);
  assert.equal(personaShellSource.includes("profileHref?: string"), true);
  assert.equal(personaShellSource.includes("/dashboard/profil"), false);
});
