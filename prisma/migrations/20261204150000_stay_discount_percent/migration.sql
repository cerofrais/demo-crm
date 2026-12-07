-- The invoice discount is now a percentage of room + extras.
ALTER TABLE "Stay" ADD COLUMN "discountPct" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- Carry over any rupee discount as the percentage it amounted to. Nights are
-- counted between the two Indian calendar dates, never fewer than one.
WITH sums AS (
  SELECT s."id",
    GREATEST(1, (s."checkOut" + INTERVAL '330 minutes')::date - (s."checkIn" + INTERVAL '330 minutes')::date) * s."ratePerNightPaise"::numeric
    + COALESCE((
        SELECT SUM((e->>'amountPaise')::numeric * GREATEST(1, COALESCE((e->>'quantity')::numeric, 1)))
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(s."extras") = 'array' THEN s."extras" ELSE '[]'::jsonb END) e
      ), 0) AS subtotal
  FROM "Stay" s
  WHERE s."discountPaise" > 0
)
UPDATE "Stay" s
SET "discountPct" = LEAST(100, ROUND(s."discountPaise" * 100 / sums.subtotal, 2))
FROM sums
WHERE s."id" = sums."id" AND sums.subtotal > 0;
