-- Additive: one flag on the attendance day, filled from the monthly report.
ALTER TABLE "AttendanceDay" ADD COLUMN "earlyOut" BOOLEAN NOT NULL DEFAULT false;
