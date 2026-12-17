export type PaymentProvider = "clictopay" | "mock";

export type CheckoutRequest = {
  orderId: string;
  amountMillimes: number;
  currency: "TND";
  customerName: string;
  customerEmail: string;
  locale: "fr" | "ar" | "en";
  description?: string;
  sessionTimeoutSecs?: number;
  existingExternalPaymentId?: string | null;
  existingCheckoutUrl?: string | null;
};

export type CheckoutSession = {
  provider: PaymentProvider;
  externalPaymentId: string | null;
  checkoutUrl: string;
  raw?: Record<string, unknown>;
};

export type VerificationResult = {
  status: "paid" | "pending" | "failed" | "expired";
  externalPaymentId?: string;
  amountMillimes?: number;
  currency?: string;
  merchantReference?: string;
  failureReason?: string;
  raw?: Record<string, unknown>;
};

export type RefundResult = {
  refunded: boolean;
  amountMillimes: number;
  externalRefundId?: string;
  raw?: Record<string, unknown>;
};

export interface PaymentGateway {
  readonly name: PaymentProvider;
  isConfigured(): boolean;
  createCheckout(request: CheckoutRequest): Promise<CheckoutSession>;
  verify(externalPaymentId: string, expectedAmountMillimes?: number): Promise<VerificationResult>;
  refund(externalPaymentId: string, amountMillimes: number): Promise<RefundResult>;
}

export class PaymentConfigurationError extends Error {}
export class PaymentProviderTimeoutError extends Error {}
