CREATE TABLE "support_cases" (
    "id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "patient_email" TEXT NOT NULL,
    "submission_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "support_cases_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "support_cases_submission_id_fkey" FOREIGN KEY ("submission_id") REFERENCES "submissions"("id") ON DELETE SET NULL,
    CONSTRAINT "support_cases_channel_check" CHECK ("channel" IN ('EMAIL', 'PLAYGROUND')),
    CONSTRAINT "support_cases_status_check" CHECK ("status" IN ('OPEN', 'WAITING_PATIENT', 'WAITING_DOCTOR', 'NEEDS_HUMAN', 'CLOSED'))
);

CREATE INDEX "support_cases_status_idx" ON "support_cases"("status");

CREATE TABLE "support_case_messages" (
    "id" TEXT NOT NULL,
    "case_id" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "from" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "sent_at" TIMESTAMP(3) NOT NULL,
    "outcome" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_case_messages_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "support_case_messages_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "support_cases"("id") ON DELETE CASCADE,
    CONSTRAINT "support_case_messages_direction_check" CHECK ("direction" IN ('INBOUND', 'OUTBOUND'))
);

CREATE INDEX "support_case_messages_case_id_sent_at_idx" ON "support_case_messages"("case_id", "sent_at");

CREATE TABLE "change_requests" (
    "id" TEXT NOT NULL,
    "case_id" TEXT NOT NULL,
    "submission_id" TEXT,
    "kind" TEXT NOT NULL,
    "proposed" JSONB NOT NULL,
    "summary" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "decided_by" TEXT,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "change_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "change_requests_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "support_cases"("id") ON DELETE RESTRICT,
    CONSTRAINT "change_requests_submission_id_fkey" FOREIGN KEY ("submission_id") REFERENCES "submissions"("id") ON DELETE SET NULL,
    CONSTRAINT "change_requests_kind_check" CHECK ("kind" IN ('DATES', 'EXTENSION', 'DIAGNOSIS', 'REFUND', 'MAYBE_REPLY', 'FORM', 'REVIEW')),
    CONSTRAINT "change_requests_status_check" CHECK ("status" IN ('PENDING', 'NEEDS_INFO', 'APPROVED', 'DECLINED'))
);

CREATE INDEX "change_requests_status_idx" ON "change_requests"("status");
CREATE INDEX "change_requests_case_id_idx" ON "change_requests"("case_id");
