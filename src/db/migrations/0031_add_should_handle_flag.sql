ALTER TABLE "agent_reply_flags"
    ALTER COLUMN "reply_body" DROP NOT NULL,
    DROP CONSTRAINT "agent_reply_flags_reason_check",
    ADD CONSTRAINT "agent_reply_flags_reason_check" CHECK ("reason" IN ('WRONG_INFO', 'WRONG_TONE', 'SHOULD_HAND_OFF', 'OTHER', 'WORDING', 'EDITED', 'SHOULD_HANDLE'));
