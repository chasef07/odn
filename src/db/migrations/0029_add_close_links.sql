CREATE TABLE "close_links" (
    "id" TEXT NOT NULL,
    "source_channel" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "source_closed_at" TIMESTAMP(3) NOT NULL,
    "target_id" TEXT,
    "outcome" TEXT NOT NULL,
    "matched_on" TEXT,
    "same_request" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "close_links_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "close_links_source_channel_check" CHECK ("source_channel" IN ('EMAIL', 'SMS')),
    CONSTRAINT "close_links_outcome_check" CHECK ("outcome" IN ('NONE', 'DIFFERENT', 'HELD', 'CLOSED', 'LINKED')),
    CONSTRAINT "close_links_matched_on_check" CHECK ("matched_on" IN ('EMAIL', 'PHONE', 'NAME')),
    CONSTRAINT "close_links_same_request_check" CHECK ("same_request" BETWEEN 0 AND 100),
    CONSTRAINT "close_links_target_check" CHECK (("target_id" IS NULL) = ("outcome" = 'NONE'))
);

CREATE UNIQUE INDEX "close_links_source_target_key" ON "close_links"("source_channel", "source_id", "source_closed_at", COALESCE("target_id", ''));

CREATE INDEX "close_links_target_id_idx" ON "close_links"("target_id");
