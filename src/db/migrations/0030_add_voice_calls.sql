CREATE TABLE "voice_calls" (
    "id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "caller_phone" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL,
    "ended_at" TIMESTAMP(3) NOT NULL,
    "transcript" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "voice_calls_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "voice_calls_ended_at_check" CHECK ("ended_at" >= "started_at")
);

CREATE UNIQUE INDEX "voice_calls_session_id_key" ON "voice_calls"("session_id");

CREATE INDEX "voice_calls_started_at_id_idx" ON "voice_calls"("started_at" DESC, "id" DESC);
