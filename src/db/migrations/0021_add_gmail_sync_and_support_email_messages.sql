CREATE TABLE "gmail_sync" (
    "mailbox" TEXT NOT NULL,
    "last_history_id" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "gmail_sync_pkey" PRIMARY KEY ("mailbox"),
    CONSTRAINT "gmail_sync_last_history_id_digits" CHECK ("last_history_id" ~ '^[0-9]+$')
);

CREATE TABLE "support_email_messages" (
    "id" TEXT NOT NULL,
    "gmail_message_id" TEXT NOT NULL,
    "gmail_thread_id" TEXT NOT NULL,
    "from_address" TEXT NOT NULL,
    "to_address" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body_text" TEXT NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_email_messages_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "support_email_messages_gmail_message_id_key" ON "support_email_messages"("gmail_message_id");
CREATE INDEX "support_email_messages_gmail_thread_id_idx" ON "support_email_messages"("gmail_thread_id");
