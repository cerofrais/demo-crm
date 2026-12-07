-- CreateEnum
CREATE TYPE "VisitPaymentType" AS ENUM ('paid', 'complimentary', 'gift_voucher', 'unknown');

-- CreateTable
CREATE TABLE "VisitRecord" (
    "id" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "staySheetRow" INTEGER,
    "paidSheetRow" INTEGER,
    "arrivalDate" DATE,
    "departureDate" DATE,
    "nights" INTEGER,
    "dayVisit" BOOLEAN NOT NULL DEFAULT false,
    "didNotArrive" BOOLEAN NOT NULL DEFAULT false,
    "guestName" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "nationality" TEXT,
    "occupancy" TEXT,
    "partyKey" TEXT,
    "paymentType" "VisitPaymentType" NOT NULL DEFAULT 'unknown',
    "age" INTEGER,
    "details" JSONB NOT NULL DEFAULT '{}',
    "issues" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "guestId" TEXT,
    "matchedBy" TEXT,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VisitRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VisitRecord_sourceKey_key" ON "VisitRecord"("sourceKey");

-- CreateIndex
CREATE INDEX "VisitRecord_guestId_idx" ON "VisitRecord"("guestId");

-- CreateIndex
CREATE INDEX "VisitRecord_arrivalDate_idx" ON "VisitRecord"("arrivalDate");

-- CreateIndex
CREATE INDEX "VisitRecord_phone_idx" ON "VisitRecord"("phone");

-- AddForeignKey
ALTER TABLE "VisitRecord" ADD CONSTRAINT "VisitRecord_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

