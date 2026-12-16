# Payments

`PaymentGateway` isolates provider APIs from order, booking, and entitlement business logic.

## Invariant
A browser or redirect URL never decides authoritative amount, currency, or entitlement. The server loads the sellable item (`course`, `resource`, or `booking`), creates a local order, registers the ClicToPay checkout, verifies the provider result server-to-server (`getOrderStatusExtended.do`), checks amount (millimes), currency (`788`), and merchant reference (`orderNumber === order.id`), then transactionally commits paid state + entitlement/escrow + notification + audit log.

## Providers
- **clictopay (`src/server/payments/clictopay.ts`):** active Tunisian payment gateway (SMT / Monétique Tunisie, BPC/RBS family: `register.do`, `getOrderStatusExtended.do`, `refund.do`, `reverse.do`). Uses `CLICTOPAY_BASE_URL` (HTTPS non-localhost required in production; local simulator available at `scripts/fake-clictopay.ts` on port `4010` for development and tests).
- **mock (`src/server/payments/mock.ts`):** development and staging-mock only, using an explicit signed POST confirmation. Strictly forbidden in production (`NODE_ENV=production` without staging opt-in).
- **free:** zero-millime items settle directly without calling any external payment gateway.

## Return flow & verification
1. `POST /api/payments/create` validates origin, session, rate limit, and server-side item price, creates `orders` + `payments`, and returns ClicToPay `formUrl` (reusing open pending orders idempotently).
2. ClicToPay redirects the browser to `GET /api/payments/clictopay/return`. This route never trusts query parameters; it looks up the local order, verifies any supplied `orderId` matches `payments.externalPaymentId`, calls `getOrderStatusExtended.do`, updates `orders` + `payments` and grants access in a single transaction, and redirects to `/{locale}/paiement/succes` or `/{locale}/paiement/echec`.
3. `POST /api/payments/verify` supports authenticated polling from `/{locale}/paiement/succes` if bank confirmation is still pending.
4. `POST /api/admin/payments/[id]/refund` (behind `payments.reconcile`) executes full or partial refunds via `refund.do`, records `payment_refunds` + `auditLogs`, and revokes/updates entitlements on full refund.

## Operations
Reconcile pending ClicToPay transactions with local orders regularly. Strip PAN/cardholder fields from stored gateway payloads (`sanitizeClicToPayRaw`) and never log credentials. Historical `flouci` database rows remain readable in the Admin Console as `"Flouci (ancien)"` while the Flouci provider integration is permanently retired.
