-- Phase 12: Advanced CRM — WhatsApp consent/suppression on contacts,
-- organization-scoped CRM automation rules & runs, organization-scoped WhatsApp
-- broadcasts & recipients, and outbox event type CRM_AUTOMATION_EXECUTE.

ALTER TABLE "crm_contact"
  ADD COLUMN IF NOT EXISTS "whatsapp_opt_in" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "whatsapp_opt_in_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "whatsapp_opt_out_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "whatsapp_suppressed" boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS "crm_contact_org_wa_eligible_idx"
  ON "crm_contact" ("organization_id", "status", "whatsapp_opt_in", "whatsapp_suppressed")
  WHERE "status" = 'ACTIVE'
    AND "whatsapp_opt_in" = true
    AND "whatsapp_suppressed" = false
    AND "whatsapp_opt_out_at" IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "crm_tag_id_org_unique"
  ON "crm_tag" ("id", "organization_id");

CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_template_id_org_unique"
  ON "whatsapp_template" ("id", "organization_id");

CREATE TABLE IF NOT EXISTS "crm_automation_rule" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "organization" ("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "trigger_event_type" text NOT NULL,
  "condition_stage_id" text,
  "condition_tag_id" text,
  "action_type" text NOT NULL,
  "template_id" text,
  "template_language" text,
  "parameter_mode" text NOT NULL DEFAULT 'NONE',
  "target_tag_id" text,
  "status" text NOT NULL DEFAULT 'DRAFT',
  "created_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "paused_at" timestamp with time zone,
  "last_triggered_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "crm_automation_rule_stage_org_fk"
    FOREIGN KEY ("condition_stage_id", "organization_id")
    REFERENCES "crm_pipeline_stage" ("id", "organization_id"),
  CONSTRAINT "crm_automation_rule_cond_tag_org_fk"
    FOREIGN KEY ("condition_tag_id", "organization_id")
    REFERENCES "crm_tag" ("id", "organization_id"),
  CONSTRAINT "crm_automation_rule_template_org_fk"
    FOREIGN KEY ("template_id", "organization_id")
    REFERENCES "whatsapp_template" ("id", "organization_id"),
  CONSTRAINT "crm_automation_rule_target_tag_org_fk"
    FOREIGN KEY ("target_tag_id", "organization_id")
    REFERENCES "crm_tag" ("id", "organization_id"),
  CONSTRAINT "crm_automation_rule_trigger_check"
    CHECK ("trigger_event_type" IN ('CONTACT_CREATED','STAGE_CHANGED','TAG_ATTACHED','APPOINTMENT_CREATED','ASSESSMENT_COMPLETED','ADMISSION_ACCEPTED','ADMISSION_REJECTED')),
  CONSTRAINT "crm_automation_rule_action_check"
    CHECK ("action_type" IN ('SEND_WHATSAPP_TEMPLATE','ATTACH_TAG')),
  CONSTRAINT "crm_automation_rule_param_mode_check"
    CHECK ("parameter_mode" IN ('NONE','CONTACT_FIRST_NAME','CONTACT_FULL_NAME')),
  CONSTRAINT "crm_automation_rule_status_check"
    CHECK ("status" IN ('DRAFT','ACTIVE','PAUSED'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "crm_automation_rule_id_org_unique"
  ON "crm_automation_rule" ("id", "organization_id");

CREATE INDEX IF NOT EXISTS "crm_automation_rule_org_trigger_status_idx"
  ON "crm_automation_rule" ("organization_id", "trigger_event_type", "status");

CREATE INDEX IF NOT EXISTS "crm_automation_rule_org_created_idx"
  ON "crm_automation_rule" ("organization_id", "created_at");

CREATE TABLE IF NOT EXISTS "crm_automation_run" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "organization" ("id") ON DELETE CASCADE,
  "rule_id" text NOT NULL,
  "contact_id" text NOT NULL,
  "trigger_event_type" text NOT NULL,
  "trigger_event_key" text NOT NULL,
  "status" text NOT NULL DEFAULT 'QUEUED',
  "skip_reason" text,
  "whatsapp_message_id" text REFERENCES "whatsapp_message" ("id") ON DELETE SET NULL,
  "last_error_code" text,
  "last_error_message" text,
  "processed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "crm_automation_run_rule_org_fk"
    FOREIGN KEY ("rule_id", "organization_id")
    REFERENCES "crm_automation_rule" ("id", "organization_id") ON DELETE CASCADE,
  CONSTRAINT "crm_automation_run_contact_org_fk"
    FOREIGN KEY ("contact_id", "organization_id")
    REFERENCES "crm_contact" ("id", "organization_id") ON DELETE CASCADE,
  CONSTRAINT "crm_automation_run_status_check"
    CHECK ("status" IN ('QUEUED','SUCCEEDED','SKIPPED','FAILED'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "crm_automation_run_rule_event_unique"
  ON "crm_automation_run" ("rule_id", "trigger_event_key");

CREATE INDEX IF NOT EXISTS "crm_automation_run_org_created_idx"
  ON "crm_automation_run" ("organization_id", "created_at");

CREATE INDEX IF NOT EXISTS "crm_automation_run_wa_msg_idx"
  ON "crm_automation_run" ("whatsapp_message_id")
  WHERE "whatsapp_message_id" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "crm_broadcast" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "organization" ("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "template_id" text NOT NULL,
  "template_name" text NOT NULL,
  "template_language" text NOT NULL,
  "parameter_mode" text NOT NULL DEFAULT 'NONE',
  "segment_filter" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "status" text NOT NULL DEFAULT 'QUEUED',
  "total_targeted" integer NOT NULL DEFAULT 0,
  "skipped_no_consent" integer NOT NULL DEFAULT 0,
  "skipped_suppressed_or_opt_out" integer NOT NULL DEFAULT 0,
  "skipped_invalid_phone" integer NOT NULL DEFAULT 0,
  "skipped_duplicate_phone" integer NOT NULL DEFAULT 0,
  "daily_window_key" text NOT NULL,
  "local_request_id" text,
  "created_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "queued_at" timestamp with time zone NOT NULL DEFAULT now(),
  "completed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "crm_broadcast_template_org_fk"
    FOREIGN KEY ("template_id", "organization_id")
    REFERENCES "whatsapp_template" ("id", "organization_id"),
  CONSTRAINT "crm_broadcast_param_mode_check"
    CHECK ("parameter_mode" IN ('NONE','CONTACT_FIRST_NAME','CONTACT_FULL_NAME')),
  CONSTRAINT "crm_broadcast_status_check"
    CHECK ("status" IN ('QUEUED','PROCESSING','COMPLETED','PARTIAL_FAILURE','CANCELLED')),
  CONSTRAINT "crm_broadcast_counts_nonnegative"
    CHECK (
      "total_targeted" >= 0
      AND "skipped_no_consent" >= 0
      AND "skipped_suppressed_or_opt_out" >= 0
      AND "skipped_invalid_phone" >= 0
      AND "skipped_duplicate_phone" >= 0
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS "crm_broadcast_id_org_unique"
  ON "crm_broadcast" ("id", "organization_id");

CREATE UNIQUE INDEX IF NOT EXISTS "crm_broadcast_org_request_unique"
  ON "crm_broadcast" ("organization_id", "local_request_id")
  WHERE "local_request_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "crm_broadcast_org_created_idx"
  ON "crm_broadcast" ("organization_id", "created_at");

CREATE INDEX IF NOT EXISTS "crm_broadcast_org_window_idx"
  ON "crm_broadcast" ("organization_id", "daily_window_key");

CREATE TABLE IF NOT EXISTS "crm_broadcast_recipient" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "organization" ("id") ON DELETE CASCADE,
  "broadcast_id" text NOT NULL,
  "contact_id" text NOT NULL,
  "normalized_phone" text NOT NULL,
  "whatsapp_message_id" text REFERENCES "whatsapp_message" ("id") ON DELETE SET NULL,
  "status" text NOT NULL DEFAULT 'QUEUED',
  "skip_or_error_code" text,
  "skip_or_error_message" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "crm_broadcast_recipient_broadcast_org_fk"
    FOREIGN KEY ("broadcast_id", "organization_id")
    REFERENCES "crm_broadcast" ("id", "organization_id") ON DELETE CASCADE,
  CONSTRAINT "crm_broadcast_recipient_contact_org_fk"
    FOREIGN KEY ("contact_id", "organization_id")
    REFERENCES "crm_contact" ("id", "organization_id") ON DELETE CASCADE,
  CONSTRAINT "crm_broadcast_recipient_status_check"
    CHECK ("status" IN ('QUEUED','SENT','DELIVERED','READ','FAILED','SKIPPED'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "crm_broadcast_recipient_broadcast_contact_unique"
  ON "crm_broadcast_recipient" ("broadcast_id", "contact_id");

CREATE UNIQUE INDEX IF NOT EXISTS "crm_broadcast_recipient_broadcast_phone_unique"
  ON "crm_broadcast_recipient" ("broadcast_id", "normalized_phone");

CREATE INDEX IF NOT EXISTS "crm_broadcast_recipient_wa_msg_idx"
  ON "crm_broadcast_recipient" ("whatsapp_message_id")
  WHERE "whatsapp_message_id" IS NOT NULL;

ALTER TABLE "outbox_event" DROP CONSTRAINT IF EXISTS "outbox_event_event_type_check";
ALTER TABLE "outbox_event" ADD CONSTRAINT "outbox_event_event_type_check"
  CHECK ("event_type" IN ('WHATSAPP_TEMPLATE_SEND','AUTOMATION_TRIGGER','WHATSAPP_AI_REPLY','BROADCAST_EMAIL_SEND','CONTACT_EMAIL_SEND','CRM_AUTOMATION_EXECUTE'));
