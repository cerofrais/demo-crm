-- The age stated on a pre-arrival form, for cards with no date of birth.
ALTER TABLE "Guest" ADD COLUMN "formAge" INTEGER;
ALTER TABLE "Guest" ADD COLUMN "formAgeOn" DATE;
