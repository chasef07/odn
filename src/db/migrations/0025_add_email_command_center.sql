ALTER TABLE "support_cases"
    ADD COLUMN "draft_subject" TEXT,
    ADD COLUMN "draft_body" TEXT,
    ADD COLUMN "drafted_at" TIMESTAMP(3),
    ADD COLUMN "closed_at" TIMESTAMP(3),
    ADD CONSTRAINT "support_cases_draft_check" CHECK (
        ("draft_body" IS NULL) = ("drafted_at" IS NULL)
        AND ("draft_subject" IS NULL) = ("drafted_at" IS NULL)
    ),
    ADD CONSTRAINT "support_cases_closed_at_check" CHECK (("status" = 'CLOSED') = ("closed_at" IS NOT NULL));

ALTER TABLE "support_case_messages" ADD COLUMN "written_by" TEXT;

CREATE TABLE "knowledge_entries" (
    "id" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "knowledge_entries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "knowledge_entries_text_check" CHECK (btrim("question") <> '' AND btrim("answer") <> '')
);

ALTER TABLE "knowledge_gaps"
    ADD COLUMN "resolved_by" TEXT,
    ADD COLUMN "resolved_at" TIMESTAMP(3),
    ADD COLUMN "knowledge_entry_id" TEXT,
    ADD CONSTRAINT "knowledge_gaps_resolved_check" CHECK (("resolved_by" IS NULL) = ("resolved_at" IS NULL)),
    ADD CONSTRAINT "knowledge_gaps_entry_check" CHECK ("knowledge_entry_id" IS NULL OR "resolved_at" IS NOT NULL),
    ADD CONSTRAINT "knowledge_gaps_knowledge_entry_id_fkey" FOREIGN KEY ("knowledge_entry_id") REFERENCES "knowledge_entries"("id") ON DELETE RESTRICT;

CREATE TABLE "email_agent_auto_send" (
    "tag" TEXT NOT NULL,
    "auto_send" BOOLEAN NOT NULL,
    "set_by" TEXT NOT NULL,
    "set_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_agent_auto_send_pkey" PRIMARY KEY ("tag")
);

CREATE TABLE "agent_reply_flags" (
    "id" TEXT NOT NULL,
    "case_id" TEXT NOT NULL,
    "message_id" TEXT,
    "reply_body" TEXT NOT NULL,
    "tag" TEXT,
    "template_id" TEXT,
    "reason" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "flagged_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_reply_flags_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "agent_reply_flags_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "support_cases"("id") ON DELETE CASCADE,
    CONSTRAINT "agent_reply_flags_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "support_case_messages"("id") ON DELETE CASCADE,
    CONSTRAINT "agent_reply_flags_reason_check" CHECK ("reason" IN ('WRONG_INFO', 'WRONG_TONE', 'SHOULD_HAND_OFF', 'OTHER'))
);

CREATE INDEX "agent_reply_flags_created_at_idx" ON "agent_reply_flags"("created_at");
