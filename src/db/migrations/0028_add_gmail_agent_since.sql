ALTER TABLE "gmail_sync" ADD COLUMN "agent_since" TIMESTAMP(3);

DROP TABLE "email_agent_auto_send";
