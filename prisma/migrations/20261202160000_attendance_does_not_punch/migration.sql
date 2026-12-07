-- People who work without using the punch devices: their unpunched days read as
-- unknown, not absent.
ALTER TABLE "AttendanceEmployee" ADD COLUMN "doesNotPunch" BOOLEAN NOT NULL DEFAULT false;
