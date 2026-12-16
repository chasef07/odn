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

ALTER TABLE "knowledge_gaps"
    ADD COLUMN "resolved_by" TEXT,
    ADD COLUMN "resolved_at" TIMESTAMP(3),
    ADD CONSTRAINT "knowledge_gaps_resolved_check" CHECK (("resolved_by" IS NULL) = ("resolved_at" IS NULL));

CREATE TABLE "email_agent_auto_send" (
    "tag" TEXT NOT NULL,
    "enabled_by" TEXT NOT NULL,
    "enabled_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_agent_auto_send_pkey" PRIMARY KEY ("tag")
);
