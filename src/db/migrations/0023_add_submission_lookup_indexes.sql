CREATE INDEX "submissions_lower_email_idx" ON "submissions"(lower("email"));

CREATE INDEX "submissions_patient_identity_idx" ON "submissions"(lower("patient_first_name"), lower("patient_last_name"), "patient_date_of_birth");

CREATE INDEX "submissions_status_reviewed_at_idx" ON "submissions"("status", "reviewed_at");

CREATE INDEX "submissions_phone_ten_digits_e164_idx" ON "submissions"(('+1' || regexp_replace("phone", '[^0-9]', '', 'g')));

CREATE INDEX "submissions_phone_eleven_digits_e164_idx" ON "submissions"(('+' || regexp_replace("phone", '[^0-9]', '', 'g')));
