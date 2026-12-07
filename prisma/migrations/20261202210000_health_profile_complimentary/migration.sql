-- Health records from the complimentary doctor consultation form, kept apart
-- from pre-arrival (screening form) records.
ALTER TABLE "HealthProfile" ADD COLUMN "complimentary" BOOLEAN NOT NULL DEFAULT false;
