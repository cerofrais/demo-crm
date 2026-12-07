-- An age typed on the Visit History page wins over one worked out from the
-- guest's date of birth. No age had been edited before this column existed.
ALTER TABLE "VisitRecord" ADD COLUMN "ageCorrected" BOOLEAN NOT NULL DEFAULT false;
