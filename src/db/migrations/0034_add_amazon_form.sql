ALTER TABLE "submissions" ADD COLUMN "amazon_form_requested" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "submissions" ADD COLUMN "amazon_form_condition" TEXT;
