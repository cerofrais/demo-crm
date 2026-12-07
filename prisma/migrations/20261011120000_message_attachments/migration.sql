-- Several attachments on one outbound email.
--
-- attachmentDocumentId keeps holding the first, so the Document relation and
-- every existing read stay as they were; this array holds all of them.
-- Backfilled from the singular column so older messages are consistent.
ALTER TABLE "Message" ADD COLUMN "attachmentDocumentIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

UPDATE "Message"
SET "attachmentDocumentIds" = ARRAY["attachmentDocumentId"]
WHERE "attachmentDocumentId" IS NOT NULL;
