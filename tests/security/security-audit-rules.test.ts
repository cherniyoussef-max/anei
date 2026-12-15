import test from "node:test";
import assert from "node:assert/strict";
import { findSecurityAuditFindings } from "../../scripts/security-audit";

test("security-audit allows getFreshPrimarySession under src/app/api when paired with getSessionAssurance", () => {
  const passingFixture = `
    import { NextResponse } from "next/server";
    import { getFreshPrimarySession } from "@/server/auth/session";
    import { getSessionAssurance } from "@/server/auth/assurance";

    export async function GET() {
      const session = await getFreshPrimarySession();
      if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
      const assurance = await getSessionAssurance(session.session.id);
      if (!assurance) return NextResponse.json({ error: "ASSURANCE_REQUIRED" }, { status: 403 });
      return NextResponse.json({ ok: true });
    }
  `;

  const findings = findSecurityAuditFindings("src/app/api/example/passing/route.ts", passingFixture);
  assert.deepEqual(findings, []);
});

test("security-audit flags getFreshPrimarySession under src/app/api without getSessionAssurance", () => {
  const failingFixture = `
    import { NextResponse } from "next/server";
    import { getFreshPrimarySession } from "@/server/auth/session";

    export async function GET() {
      const session = await getFreshPrimarySession();
      if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
      return NextResponse.json({ ok: true });
    }
  `;

  const findings = findSecurityAuditFindings("src/app/api/example/failing/route.ts", failingFixture);
  assert.equal(findings.length, 1);
  assert.match(findings[0], /getFreshPrimarySession without getSessionAssurance: src\/app\/api\/example\/failing\/route\.ts/);
});
