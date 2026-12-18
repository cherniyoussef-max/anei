import type { PaymentProvider } from "@/server/payments/types";

export interface PaymentCapability {
  provider: PaymentProvider;
  configured: boolean;
}

/**
 * Return only payment providers that are configured and ready for the user.
 * Unconfigured providers must never be displayed in the public checkout UI.
 */
export function filterConfiguredPaymentProviders(
  capabilities: ReadonlyArray<PaymentCapability>,
): PaymentCapability[] {
  return capabilities.filter((item) => item.configured);
}

/**
 * Whether checkout only has the local test payment option enabled.
 */
export function isMockOnlyPaymentMode(
  configuredCapabilities: ReadonlyArray<PaymentCapability>,
): boolean {
  return configuredCapabilities.length === 1 && configuredCapabilities[0]?.provider === "mock";
}
