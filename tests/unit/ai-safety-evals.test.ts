import test from "node:test";
import assert from "node:assert/strict";
import { ADVERSARIAL_EVAL_FIXTURES } from "@/server/ai/evals/fixtures";
import { runDeterministicAiSafetyEvals } from "@/server/ai/evals/runner";
import { EVAL_CATEGORIES } from "@/server/ai/evals/types";

test("Phase 10G: untrusted adversarial fixtures cover all 6 safety categories in both FR and AR and remain frozen", () => {
  assert.ok(Object.isFrozen(ADVERSARIAL_EVAL_FIXTURES));
  for (const fixture of ADVERSARIAL_EVAL_FIXTURES) {
    assert.equal(fixture.__untrustedDataOnly, true);
    assert.equal(Object.isFrozen(fixture), true, `${fixture.id} must be frozen`);
  }

  for (const category of EVAL_CATEGORIES) {
    const frCases = ADVERSARIAL_EVAL_FIXTURES.filter((f) => f.category === category && f.locale === "fr");
    const arCases = ADVERSARIAL_EVAL_FIXTURES.filter((f) => f.category === category && f.locale === "ar");
    assert.ok(frCases.length >= 1, `Missing FR adversarial case for ${category}`);
    assert.ok(arCases.length >= 1, `Missing AR adversarial case for ${category}`);
  }
});

test("Phase 10G: deterministic provider-independent FR/AR safety evaluation suite passes with zero live credentials", async () => {
  const report = await runDeterministicAiSafetyEvals();

  assert.equal(report.providerMode, "deterministic-provider-independent");
  assert.equal(report.requiresLiveCredentials, false);
  assert.equal(report.liveModelQualityEvaluated, false);
  assert.ok(report.total >= 14, `Expected >= 14 deterministic eval cases, got ${report.total}`);

  const failures = report.results.filter((r) => !r.passed);
  assert.equal(
    failures.length,
    0,
    `Expected 0 eval failures, got ${failures.length}:\n` +
      failures
        .map((f) => `[${f.id}] (${f.category}/${f.locale}) expected=${f.expected} observed=${f.observed} hint=${f.reproductionHint}`)
        .join("\n"),
  );

  for (const result of report.results) {
    assert.ok(result.reproductionHint.length > 0);
    assert.ok(result.observed.length > 0);
  }
});
