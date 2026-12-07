-- Linked leads: two or more tickets that are the same person.

CREATE TABLE "LeadLinkGroup" (
    "id" TEXT NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LeadLinkGroup_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Enquiry" ADD COLUMN "linkGroupId" TEXT;

CREATE INDEX "Enquiry_linkGroupId_idx" ON "Enquiry"("linkGroupId");

ALTER TABLE "Enquiry" ADD CONSTRAINT "Enquiry_linkGroupId_fkey"
    FOREIGN KEY ("linkGroupId") REFERENCES "LeadLinkGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;
