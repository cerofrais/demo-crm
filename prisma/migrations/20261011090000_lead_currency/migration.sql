-- The currency a lead's amounts are in (quote, per-day rate, derived total).
--
-- Defaulted to INR, which is what every existing row is: the amount columns
-- were named for it and nothing has ever stored anything else.
ALTER TABLE "Enquiry" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'INR';
