CREATE TABLE "email_agent_pause" (
    "id" BOOLEAN NOT NULL DEFAULT TRUE,
    "paused" BOOLEAN NOT NULL,
    "set_by" TEXT NOT NULL,
    "set_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_agent_pause_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "email_agent_pause_one_row" CHECK ("id")
);

ALTER TABLE "support_cases"
    ADD COLUMN "draft_template_id" TEXT,
    ADD CONSTRAINT "support_cases_draft_template_check" CHECK ("draft_template_id" IS NULL OR "drafted_at" IS NOT NULL);

ALTER TABLE "support_case_messages" ADD COLUMN "template_id" TEXT;

CREATE TABLE "replaced_drafts" (
    "id" TEXT NOT NULL,
    "case_id" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "template_id" TEXT,
    "drafted_at" TIMESTAMP(3) NOT NULL,
    "replaced_at" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "replaced_by" TEXT,

    CONSTRAINT "replaced_drafts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "replaced_drafts_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "support_cases"("id") ON DELETE CASCADE,
    CONSTRAINT "replaced_drafts_reason_check" CHECK ("reason" IN ('REDRAFTED', 'AGENT_SENT', 'TEAM_REPLIED', 'DISCARDED', 'CLOSED'))
);

CREATE INDEX "replaced_drafts_case_id_replaced_at_idx" ON "replaced_drafts"("case_id", "replaced_at");

ALTER TABLE "agent_reply_flags"
    ADD COLUMN "suggested_body" TEXT,
    DROP CONSTRAINT "agent_reply_flags_reason_check",
    ADD CONSTRAINT "agent_reply_flags_reason_check" CHECK ("reason" IN ('WRONG_INFO', 'WRONG_TONE', 'SHOULD_HAND_OFF', 'OTHER', 'WORDING', 'EDITED')),
    ADD CONSTRAINT "agent_reply_flags_suggested_body_check" CHECK (("suggested_body" IS NOT NULL) = ("reason" IN ('WORDING', 'EDITED')));
