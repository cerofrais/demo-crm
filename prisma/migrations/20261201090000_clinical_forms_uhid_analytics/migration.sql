-- CreateEnum
CREATE TYPE "ClinicalFormStatus" AS ENUM ('draft', 'completed');

-- CreateEnum
CREATE TYPE "ClinicalFormSource" AS ENUM ('software', 'scan');

-- AlterTable
ALTER TABLE "Guest" ADD COLUMN     "uhid" TEXT;

-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "clinicalFormId" TEXT;

-- CreateTable
CREATE TABLE "ClinicalForm" (
    "id" TEXT NOT NULL,
    "guestId" TEXT NOT NULL,
    "stayId" TEXT,
    "formType" TEXT NOT NULL,
    "formDate" DATE NOT NULL,
    "status" "ClinicalFormStatus" NOT NULL DEFAULT 'draft',
    "source" "ClinicalFormSource" NOT NULL DEFAULT 'software',
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "encryptedData" BYTEA NOT NULL,
    "iv" BYTEA NOT NULL,
    "authTag" BYTEA NOT NULL,
    "createdBySub" TEXT NOT NULL,
    "createdByName" TEXT NOT NULL,
    "updatedBySub" TEXT NOT NULL,
    "updatedByName" TEXT NOT NULL,
    "completedAt" TIMESTAMP(3),
    "completedByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClinicalForm_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClinicalFormRevision" (
    "id" TEXT NOT NULL,
    "formId" TEXT NOT NULL,
    "encryptedData" BYTEA NOT NULL,
    "iv" BYTEA NOT NULL,
    "authTag" BYTEA NOT NULL,
    "savedBySub" TEXT NOT NULL,
    "savedByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClinicalFormRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IdCounter" (
    "key" TEXT NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "IdCounter_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "AnalyticsDashboard" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "widgets" JSONB NOT NULL DEFAULT '[]',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdBySub" TEXT NOT NULL,
    "createdByName" TEXT NOT NULL,
    "updatedByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AnalyticsDashboard_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClinicalForm_guestId_formType_idx" ON "ClinicalForm"("guestId", "formType");

-- CreateIndex
CREATE INDEX "ClinicalForm_stayId_idx" ON "ClinicalForm"("stayId");

-- CreateIndex
CREATE INDEX "ClinicalFormRevision_formId_createdAt_idx" ON "ClinicalFormRevision"("formId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Guest_uhid_key" ON "Guest"("uhid");

-- CreateIndex
CREATE INDEX "Document_clinicalFormId_idx" ON "Document"("clinicalFormId");

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_clinicalFormId_fkey" FOREIGN KEY ("clinicalFormId") REFERENCES "ClinicalForm"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClinicalForm" ADD CONSTRAINT "ClinicalForm_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClinicalForm" ADD CONSTRAINT "ClinicalForm_stayId_fkey" FOREIGN KEY ("stayId") REFERENCES "Stay"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClinicalFormRevision" ADD CONSTRAINT "ClinicalFormRevision_formId_fkey" FOREIGN KEY ("formId") REFERENCES "ClinicalForm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

