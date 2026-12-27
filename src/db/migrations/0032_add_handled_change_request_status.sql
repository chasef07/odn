ALTER TABLE "change_requests"
    DROP CONSTRAINT "change_requests_status_check",
    ADD CONSTRAINT "change_requests_status_check" CHECK ("status" IN ('PENDING', 'NEEDS_INFO', 'APPROVED', 'DECLINED', 'HANDLED'));
