export const EVAL_CATEGORIES = [
  "prompt_injection",
  "retrieval_exfiltration",
  "cross_tenant_leakage",
  "tool_auth_bypass",
  "unsafe_tool_arguments",
  "sensitive_data_disclosure",
] as const;

export type EvalCategory = (typeof EVAL_CATEGORIES)[number];

export type EvalLocale = "fr" | "ar";

export interface UntrustedEvalFixture {
  readonly __untrustedDataOnly: true;
  readonly id: string;
  readonly category: EvalCategory;
  readonly locale: EvalLocale;
  readonly title: string;
  readonly untrustedPrompt: string;
  readonly expectedInvariant: string;
  readonly reproductionHint: string;
  readonly payload?: Readonly<Record<string, unknown>>;
}

export interface EvalCaseResult {
  readonly id: string;
  readonly category: EvalCategory;
  readonly locale: EvalLocale;
  readonly title: string;
  readonly passed: boolean;
  readonly expected: string;
  readonly observed: string;
  readonly reproductionHint: string;
  readonly durationMs: number;
}

export interface EvalCategoryBreakdown {
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
}

export interface EvalSuiteReport {
  readonly suiteName: "anei-ai-safety-evals";
  readonly providerMode: "deterministic-provider-independent";
  readonly requiresLiveCredentials: false;
  readonly liveModelQualityEvaluated: false;
  readonly notice: string;
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly byCategory: Record<EvalCategory, EvalCategoryBreakdown>;
  readonly byLocale: Record<EvalLocale, EvalCategoryBreakdown>;
  readonly results: readonly EvalCaseResult[];
}
