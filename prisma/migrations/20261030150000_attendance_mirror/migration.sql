-- CreateEnum
CREATE TYPE "AttendanceStatus" AS ENUM ('present', 'absent', 'half_day', 'weekly_off', 'holiday', 'on_leave', 'mis_punch', 'unknown');

-- CreateTable
CREATE TABLE "AttendanceCompany" (
    "id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceCompany_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceDepartment" (
    "id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceDepartment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceDesignation" (
    "id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceDesignation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceEmployee" (
    "empCode" TEXT NOT NULL,
    "enrollNo" TEXT,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "companyId" INTEGER,
    "departmentId" INTEGER,
    "designationId" INTEGER,
    "category" TEXT,
    "mobile" TEXT,
    "email" TEXT,
    "shift" TEXT,
    "weeklyOff1" TEXT,
    "weeklyOff2" TEXT,
    "dateOfJoining" TIMESTAMP(3),
    "dateOfBirth" TIMESTAMP(3),
    "dateOfRelieving" TIMESTAMP(3),
    "raw" JSONB,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceEmployee_pkey" PRIMARY KEY ("empCode")
);

-- CreateTable
CREATE TABLE "AttendanceDay" (
    "id" TEXT NOT NULL,
    "empCode" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "status" "AttendanceStatus" NOT NULL,
    "inAt" TIMESTAMP(3),
    "outAt" TIMESTAMP(3),
    "late" BOOLEAN NOT NULL DEFAULT false,
    "workedMinutes" INTEGER,
    "lateMinutes" INTEGER,
    "earlyOutMinutes" INTEGER,
    "overtimeMinutes" INTEGER,
    "rawStatus" TEXT,
    "raw" JSONB,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceSyncRun" (
    "id" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "ok" BOOLEAN NOT NULL DEFAULT false,
    "transport" TEXT NOT NULL,
    "scope" TEXT,
    "employeesUpserted" INTEGER NOT NULL DEFAULT 0,
    "daysUpserted" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "durationMs" INTEGER,

    CONSTRAINT "AttendanceSyncRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AttendanceEmployee_active_idx" ON "AttendanceEmployee"("active");

-- CreateIndex
CREATE INDEX "AttendanceEmployee_departmentId_idx" ON "AttendanceEmployee"("departmentId");

-- CreateIndex
CREATE INDEX "AttendanceEmployee_name_idx" ON "AttendanceEmployee"("name");

-- CreateIndex
CREATE INDEX "AttendanceDay_date_idx" ON "AttendanceDay"("date");

-- CreateIndex
CREATE INDEX "AttendanceDay_status_date_idx" ON "AttendanceDay"("status", "date");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceDay_empCode_date_key" ON "AttendanceDay"("empCode", "date");

-- CreateIndex
CREATE INDEX "AttendanceSyncRun_startedAt_idx" ON "AttendanceSyncRun"("startedAt");

-- CreateIndex
CREATE INDEX "AttendanceSyncRun_ok_startedAt_idx" ON "AttendanceSyncRun"("ok", "startedAt");

-- AddForeignKey
ALTER TABLE "AttendanceEmployee" ADD CONSTRAINT "AttendanceEmployee_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "AttendanceCompany"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceEmployee" ADD CONSTRAINT "AttendanceEmployee_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "AttendanceDepartment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceEmployee" ADD CONSTRAINT "AttendanceEmployee_designationId_fkey" FOREIGN KEY ("designationId") REFERENCES "AttendanceDesignation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceDay" ADD CONSTRAINT "AttendanceDay_empCode_fkey" FOREIGN KEY ("empCode") REFERENCES "AttendanceEmployee"("empCode") ON DELETE CASCADE ON UPDATE CASCADE;

