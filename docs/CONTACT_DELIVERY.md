# Contact requests and email delivery

1. The French and Arabic contact pages submit to `POST /api/contact`. The route validates origin and field bounds, limits submissions by browser fingerprint and destination address, and treats a replay of the same request UUID and content as the same submission.
2. One PostgreSQL transaction writes `contact_messages` and two `outbox_event` rows. Each job contains only the message reference, email purpose, and language. The confirmation page displays the reference once the transaction commits.
3. The web function starts the two jobs after responding. The support notification goes to the configured `CONTACT_EMAIL` with the sender in Reply-To and a link to the protected admin inbox. The sender acknowledgment contains a reference and uses the form language.
4. Each SMTP delivery is tracked separately. `SUCCEEDED` means the SMTP relay accepted the transmission. Bounces, spam placement, and recipient inbox arrival are outside that status. Temporary failures stay queued with backoff. The protected Vercel cron provides a daily recovery run, and the ANEI outbox worker can process due jobs when it is running.
5. The protected **Messages & Demandes de Contact** inbox shows both delivery states. An operator can retry failed emails without resending successful jobs. Records received before tracking was introduced display **Non suivi**. The SMTP protocol has an at-least-once edge case if the relay accepts a message and the worker stops before persisting the result. ANEI reuses the same email Message-ID when retrying.

## Production configuration

Apply `drizzle/0060_contact_email_outbox.sql` through the existing migration command before deploying the API. Keep the verified SMTP settings and internal `CONTACT_EMAIL` in Vercel. Configure `CRON_SECRET` as a secret. The daily job runs at 07:00 UTC and only claims contact email jobs.

## Local delivery verification

Run `node tests/e2e/fixtures/contact-smtp.mjs /absolute/path/to/an/empty/capture-directory`. The fixture binds loopback port 2527, accepts only `example.test` recipients, and rejects the first acknowledgment to `flaky-contact@example.test` with SMTP 451. Start the local app with that SMTP host and port, empty SMTP credentials, a sender on `example.test`, and `CONTACT_EMAIL=support@example.test`. Set `CONTACT_TEST_SMTP_CAPTURE_DIR` to the capture directory and run `npm run test:e2e -- tests/e2e/contact-delivery.spec.ts`. Use a seeded local database and restart the capture fixture when repeating the test.
