-- Leads opened by a pre-arrival form get a source of their own instead of
-- "email", which is only how the form arrives. Existing ones are moved by
-- scripts/backfill-pre-arrival-source.ts.
ALTER TYPE "LeadSource" ADD VALUE IF NOT EXISTS 'pre_arrival';
