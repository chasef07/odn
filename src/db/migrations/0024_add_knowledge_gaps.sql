CREATE TABLE "knowledge_gaps" (
    "id" TEXT NOT NULL,
    "case_id" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_gaps_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "knowledge_gaps_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "support_cases"("id") ON DELETE CASCADE
);

CREATE INDEX "knowledge_gaps_created_at_idx" ON "knowledge_gaps"("created_at");

CREATE INDEX "knowledge_gaps_case_id_idx" ON "knowledge_gaps"("case_id");
