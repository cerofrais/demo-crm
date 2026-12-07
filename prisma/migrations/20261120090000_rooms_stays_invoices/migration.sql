-- CreateEnum
CREATE TYPE "RoomStatus" AS ENUM ('ready', 'blocked', 'maintenance', 'notready');

-- CreateEnum
CREATE TYPE "StayStatus" AS ENUM ('booked', 'checked_in', 'checked_out', 'cancelled');

-- CreateEnum
CREATE TYPE "TransportMode" AS ENUM ('self', 'tre');

-- CreateTable
CREATE TABLE "Room" (
    "code" TEXT NOT NULL,
    "category" "RoomCategory" NOT NULL,
    "wing" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "status" "RoomStatus" NOT NULL DEFAULT 'ready',
    "note" TEXT,
    "hkNote" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Room_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "Stay" (
    "id" TEXT NOT NULL,
    "guestId" TEXT NOT NULL,
    "enquiryId" TEXT NOT NULL,
    "roomCode" TEXT NOT NULL,
    "occupancy" "Occupancy" NOT NULL,
    "companionName" TEXT,
    "companionGender" TEXT,
    "checkIn" TIMESTAMP(3) NOT NULL,
    "checkOut" TIMESTAMP(3) NOT NULL,
    "tentative" BOOLEAN NOT NULL DEFAULT false,
    "pickupMode" "TransportMode" NOT NULL DEFAULT 'self',
    "pickupAt" TIMESTAMP(3),
    "pickupLocation" TEXT,
    "dropMode" "TransportMode" NOT NULL DEFAULT 'self',
    "dropAt" TIMESTAMP(3),
    "dropLocation" TEXT,
    "ratePerNightPaise" INTEGER NOT NULL,
    "discountPaise" INTEGER NOT NULL DEFAULT 0,
    "extras" JSONB NOT NULL DEFAULT '[]',
    "note" TEXT,
    "status" "StayStatus" NOT NULL DEFAULT 'booked',
    "checkedInAt" TIMESTAMP(3),
    "checkedOutAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "invoiceNumber" TEXT,
    "invoiceIssuedAt" TIMESTAMP(3),
    "revision" INTEGER NOT NULL DEFAULT 1,
    "notifiedRevision" INTEGER NOT NULL DEFAULT 0,
    "lastNotifiedAt" TIMESTAMP(3),
    "createdBySub" TEXT NOT NULL,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Stay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StayPayment" (
    "id" TEXT NOT NULL,
    "stayId" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "method" TEXT NOT NULL,
    "reference" TEXT,
    "note" TEXT,
    "recordedBySub" TEXT NOT NULL,
    "recordedByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StayPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StayChange" (
    "id" TEXT NOT NULL,
    "stayId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "summary" TEXT[],
    "actorSub" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StayChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StayNotification" (
    "id" TEXT NOT NULL,
    "stayId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "toEmail" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "messageId" TEXT,
    "changes" TEXT[],
    "sentBySub" TEXT NOT NULL,
    "sentByName" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StayNotification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillingSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "legalName" TEXT NOT NULL DEFAULT '',
    "addressLines" TEXT NOT NULL DEFAULT '',
    "gstin" TEXT NOT NULL DEFAULT '',
    "stateName" TEXT NOT NULL DEFAULT '',
    "sacCode" TEXT NOT NULL DEFAULT '996311',
    "gstRatePct" INTEGER NOT NULL DEFAULT 12,
    "bankDetails" TEXT NOT NULL DEFAULT '',
    "invoicePrefix" TEXT NOT NULL DEFAULT 'TRE',
    "invoiceSeqFy" TEXT NOT NULL DEFAULT '',
    "invoiceSeq" INTEGER NOT NULL DEFAULT 0,
    "footerNote" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BillingSettings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Stay_invoiceNumber_key" ON "Stay"("invoiceNumber");

-- CreateIndex
CREATE INDEX "Stay_roomCode_status_idx" ON "Stay"("roomCode", "status");

-- CreateIndex
CREATE INDEX "Stay_guestId_idx" ON "Stay"("guestId");

-- CreateIndex
CREATE INDEX "Stay_enquiryId_idx" ON "Stay"("enquiryId");

-- CreateIndex
CREATE INDEX "Stay_checkIn_idx" ON "Stay"("checkIn");

-- CreateIndex
CREATE INDEX "Stay_status_checkIn_idx" ON "Stay"("status", "checkIn");

-- CreateIndex
CREATE INDEX "StayPayment_stayId_idx" ON "StayPayment"("stayId");

-- CreateIndex
CREATE INDEX "StayChange_stayId_revision_idx" ON "StayChange"("stayId", "revision");

-- CreateIndex
CREATE INDEX "StayNotification_stayId_sentAt_idx" ON "StayNotification"("stayId", "sentAt");

-- AddForeignKey
ALTER TABLE "Stay" ADD CONSTRAINT "Stay_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Stay" ADD CONSTRAINT "Stay_enquiryId_fkey" FOREIGN KEY ("enquiryId") REFERENCES "Enquiry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Stay" ADD CONSTRAINT "Stay_roomCode_fkey" FOREIGN KEY ("roomCode") REFERENCES "Room"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StayPayment" ADD CONSTRAINT "StayPayment_stayId_fkey" FOREIGN KEY ("stayId") REFERENCES "Stay"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StayChange" ADD CONSTRAINT "StayChange_stayId_fkey" FOREIGN KEY ("stayId") REFERENCES "Stay"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StayNotification" ADD CONSTRAINT "StayNotification_stayId_fkey" FOREIGN KEY ("stayId") REFERENCES "Stay"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The 20 rooms, as the front desk numbers them.
INSERT INTO "Room" ("code","category","wing","sortOrder","updatedAt") VALUES
  ('A1','executive','A wing',1,now()),
  ('A2','executive','A wing',2,now()),
  ('A3','executive','A wing',3,now()),
  ('A4','executive','A wing',4,now()),
  ('A5','executive','A wing',5,now()),
  ('A6','executive','A wing',6,now()),
  ('B1','executive','B wing',7,now()),
  ('B2','executive','B wing',8,now()),
  ('B3','executive','B wing',9,now()),
  ('B4','executive','B wing',10,now()),
  ('B5','executive','B wing',11,now()),
  ('B6','executive','B wing',12,now()),
  ('C1','executive','C wing',13,now()),
  ('C2','executive','C wing',14,now()),
  ('C3','executive','C wing',15,now()),
  ('C4','executive','C wing',16,now()),
  ('C5','executive','C wing',17,now()),
  ('C6','executive','C wing',18,now()),
  ('D1','premium','Deluxe / Premium',19,now()),
  ('D2','premium','Deluxe / Premium',20,now())
ON CONFLICT ("code") DO NOTHING;

-- Billing settings: one row, filled in from the Rooms > Billing screen.
INSERT INTO "BillingSettings" ("id","updatedAt") VALUES ('default', now()) ON CONFLICT ("id") DO NOTHING;
