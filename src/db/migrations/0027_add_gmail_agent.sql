ALTER TABLE "support_email_messages"
    ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'PATIENT',
    ADD COLUMN "from_header" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "rfc_message_id" TEXT,
    ADD COLUMN "references_header" TEXT,
    ADD COLUMN "reply_to" TEXT,
    ADD COLUMN "dmarc" TEXT NOT NULL DEFAULT 'none',
    ADD COLUMN "status" TEXT NOT NULL DEFAULT 'SKIPPED',
    ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "last_error" TEXT,
    ADD COLUMN "claimed_at" TIMESTAMP(3),
    ADD COLUMN "case_id" TEXT,
    ADD COLUMN "case_message_id" TEXT,
    ADD CONSTRAINT "support_email_messages_kind_check" CHECK ("kind" IN ('PATIENT', 'TEAM')),
    ADD CONSTRAINT "support_email_messages_dmarc_check" CHECK ("dmarc" IN ('pass', 'fail', 'none')),
    ADD CONSTRAINT "support_email_messages_status_check" CHECK ("status" IN ('PENDING', 'CLAIMED', 'IMPORTED', 'PARKED', 'SKIPPED')),
    ADD CONSTRAINT "support_email_messages_claimed_check" CHECK (("status" = 'CLAIMED') <= ("claimed_at" IS NOT NULL)),
    ADD CONSTRAINT "support_email_messages_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "support_cases"("id") ON DELETE SET NULL,
    ADD CONSTRAINT "support_email_messages_case_message_id_fkey" FOREIGN KEY ("case_message_id") REFERENCES "support_case_messages"("id") ON DELETE SET NULL;

ALTER TABLE "support_email_messages" ALTER COLUMN "status" SET DEFAULT 'PENDING';

CREATE INDEX "support_email_messages_status_received_at_idx" ON "support_email_messages"("status", "received_at");
CREATE INDEX "support_email_messages_case_id_idx" ON "support_email_messages"("case_id");

CREATE TABLE "gmail_sends" (
    "id" TEXT NOT NULL,
    "send_key" TEXT NOT NULL,
    "case_id" TEXT NOT NULL,
    "gmail_thread_id" TEXT NOT NULL,
    "to_address" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "gmail_message_id" TEXT,
    "case_message_id" TEXT,
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL,
    "sent_at" TIMESTAMP(3),

    CONSTRAINT "gmail_sends_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gmail_sends_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "support_cases"("id") ON DELETE CASCADE,
    CONSTRAINT "gmail_sends_case_message_id_fkey" FOREIGN KEY ("case_message_id") REFERENCES "support_case_messages"("id") ON DELETE SET NULL,
    CONSTRAINT "gmail_sends_status_check" CHECK ("status" IN ('SENDING', 'SENT', 'FAILED')),
    CONSTRAINT "gmail_sends_sent_check" CHECK (("status" = 'SENT') = ("gmail_message_id" IS NOT NULL AND "sent_at" IS NOT NULL))
);

CREATE UNIQUE INDEX "gmail_sends_send_key_key" ON "gmail_sends"("send_key");
CREATE UNIQUE INDEX "gmail_sends_gmail_message_id_key" ON "gmail_sends"("gmail_message_id");
CREATE INDEX "gmail_sends_case_id_idx" ON "gmail_sends"("case_id");
