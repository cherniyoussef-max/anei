# ANEI booking, access, and learning architecture

## Appointment requests

```mermaid
flowchart LR
  A[Public AVS or specialist profile] --> B[Appointment request]
  B --> C[Assured session, trusted origin, rate limit and validated slot]
  C --> D[PostgreSQL transaction]
  D --> E[Appointment and recipient notification]
  E --> F[AVS or specialist workspace]
  F --> G[Authorized appointment decision]
  G --> H[Requester notification and audit record]
```

| Step | Owner | Reason |
| --- | --- | --- |
| Select a slot | Public profile and appointment form | The calendar uses Tunis dates and the practitioner’s schedule. Fictional directory examples stay interactive and create zero database rows. |
| Submit | `POST /api/avs/bookings` | The endpoint obtains the requester from Better Auth, applies session assurance and origin validation, and validates the calendar and appointment mode on the server. The practitioner needs a linked account and an active membership for the directory type. |
| Reserve and notify | PostgreSQL | A per-practitioner, per-day lock serializes slot creation. The existing unique index remains a database constraint. The appointment and recipient notification commit together. |
| Review | `/avs/espace` or `/specialist/consultations` | Each workspace shows its own requests and notifications. The practitioner’s active membership and profile ownership govern access. |
| Decide | Practitioner and legacy AVS endpoints, administrative endpoint, shared booking service | The service locks the row and validates the state transition. A repeated decision returns the current state. The first decision writes the audit event and requester notification in the same transaction. |
| Follow status | Parent or learner dashboard and `/mes-rendez-vous` | Requests are selected by session user ID. Dashboard messages contain a brief status and a link. Appointment details stay inside the authenticated workspace. |

**In-person path.** The booking can be confirmed and marked complete, with payment due on site. The booking state records the practitioner’s operational decision.

**Online path.** The request records the quoted amount and remains pending payment. The ANEI commerce gateway currently handles course, webinar, and resource orders. Booking settlement needs a booking-specific payment reference, provider verification of the amount and currency, replay-safe confirmation, refund and payout reconciliation, and a participant-only video session. The booking endpoint currently creates none of these external effects. Existing historical escrow labels need provider reconciliation before an operator can treat them as evidence of a charge.

## Login and dashboard access

| Layer | Authority | Reason |
| --- | --- | --- |
| Identity | Better Auth user and assured session | A browser label, callback parameter, or legacy profile type cannot authorize entry. |
| Workspace | `persona_membership` | The active primary membership sets the default home. Each professional workspace checks its own active membership. An approved second membership can open its own workspace independently. |
| Mutation | Super admin with a fresh session | Membership status, primary assignment, and professional category changes require fresh privilege. The generic profile editor cannot write the type. |
| Legacy shortcuts | Canonical persona pages | Old learner-dashboard URLs redirect into the actual persona workspace. Public overview pages use explanatory content without querying a real workspace. |
| Institution interventions | Scoped specialist queue | Unassigned entries show triage information. School and case details become available to the assigned specialist. Claiming a case is conditional on its current assignment and stage. |

**AVS qualification.** A course needs explicit AVS accreditation. Once the learner finishes the course and earns at least 80% on its final exam, the certification engine checks the stored enrollment and graded attempt, creates a unique AVS identifier and a stable certification record, and queues the AVS membership for review. The super admin can approve it, assign it as primary, and publish the directory profile through the category workflow. The learner’s existing workspace stays available through its own membership. A specialist qualification and an AVS qualification are separate decisions.

## Upload, playback, practice, and final assessment

| Step | Owner | Reason |
| --- | --- | --- |
| Upload video | Course editor and admin upload endpoint | The endpoint validates the file declaration and creates a direct Cloudflare upload requiring signed playback. The browser reports upload and encoding separately. ANEI’s stored-file uploader uses the returned file reference after finalization. |
| Authorize playback | Playback endpoint and storage route | An active or completed enrollment grants private lesson playback. A deliberately published preview can be public. ANEI-hosted video also checks access on the byte and metadata endpoints. Object storage signers accept valid relative object keys and issue expiring links. |
| Select quality | Cloudflare HLS and the lesson player | Automatic quality uses the stream’s adaptive logic. The manual selector lists the resolutions in the manifest and switches renditions without changing the lesson. An MP4 has the single resolution uploaded by the author. |
| Resume learning | Lesson progress service | The dashboard uses recorded durations. Video watch position is saved during playback, and the server evaluates the configured completion threshold. Position estimates UX progress and does not prove continuous viewing. |
| Practise | Published lesson QCM | The browser gets prompts and options. The server validates the enrollment and submitted options, scores exact multi-answer selections, and returns feedback after submission. The attempt and review-queue additions commit together. |
| Qualify | Final assessment and certificate services | The final assessment is course-level, with server-side scoring and stored evidence. A module assessment or a practice QCM cannot issue the course’s professional qualification. The course editor prevents replacing an exam that already has attempts. |

### Bilingual lesson example

- **FR.** Dans une classe inclusive, le passage d’une activité de groupe à un travail individuel surprend un élève. Montrez une routine en trois étapes avec un support visuel, puis demandez à l’apprenant de choisir toutes les actions adaptées. Les bonnes réponses sont d’afficher les étapes et de prévenir avant le changement. Après le retour, demandez à l’apprenant de préparer une routine pour une activité de sa propre classe.
- **AR.** في قسم دامج، يفاجئ الانتقال من نشاط جماعي إلى عمل فردي أحد التلاميذ. اعرض روتينًا من ثلاث مراحل مع وسيلة بصرية، ثم اطلب من المتعلّم اختيار جميع الإجراءات المناسبة. الإجابتان الصحيحتان هما عرض المراحل والتنبيه قبل الانتقال. بعد التغذية الراجعة، اطلب منه إعداد روتين لنشاط في قسمه.

## Verification and release boundaries

The local browser fixtures use separate accounts, a disposable enrollment, and test appointment records. They cover the French and Arabic simulations, workspace routing, real appointment requests, dashboard notification ownership, retry behavior, and multi-answer scoring. The rendition check uses locally generated 360p and 720p HLS video. The qualification test uses a stored exam attempt.

A production Cloudflare upload of a real course file and an actual booking payment require their provider environments. The simple Cloudflare upload path validates its 200 MB file limit. Files above that require a resumable upload workflow.
