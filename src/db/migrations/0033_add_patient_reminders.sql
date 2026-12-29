CREATE TABLE "patient_reminder_start" (
    "id" BOOLEAN NOT NULL DEFAULT TRUE,
    "since" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "patient_reminder_start_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "patient_reminder_start_one_row" CHECK ("id")
);

CREATE TABLE "patient_reminders" (
    "id" TEXT NOT NULL,
    "question_id" TEXT NOT NULL,
    "asked_at" TIMESTAMP(3) NOT NULL,
    "step" INTEGER NOT NULL,
    "claimed_at" TIMESTAMP(3) NOT NULL,
    "sent_at" TIMESTAMP(3),
    "error" TEXT,

    CONSTRAINT "patient_reminders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "patient_reminders_step_check" CHECK ("step" BETWEEN 1 AND 3)
);

CREATE UNIQUE INDEX "patient_reminders_question_id_asked_at_step_key" ON "patient_reminders"("question_id", "asked_at", "step");
