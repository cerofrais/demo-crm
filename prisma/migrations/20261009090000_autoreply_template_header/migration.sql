-- The header image a template auto-reply sends above its text.
--
-- Meta rejects a header-image template whose picture is missing, and an
-- automatic reply has nobody to ask for one at send time — so it is chosen
-- once, with the rule, and uploaded to Meta on each reply.
ALTER TABLE "AutoReply" ADD COLUMN "templateHeaderDocumentId" TEXT;

ALTER TABLE "AutoReply"
  ADD CONSTRAINT "AutoReply_templateHeaderDocumentId_fkey"
  FOREIGN KEY ("templateHeaderDocumentId") REFERENCES "Document"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
