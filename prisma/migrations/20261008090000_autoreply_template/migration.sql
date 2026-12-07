-- Template-based auto-replies on a Cloud API number.
--
-- A trigger rule can now answer with one of Meta's approved templates instead
-- of free text: the template carries the buttons and header Meta approved
-- with it, which a free-form message cannot. Null name/language = the
-- existing free-text behaviour, so every rule already configured is
-- unaffected.
ALTER TABLE "AutoReply"
  ADD COLUMN "templateName" TEXT,
  ADD COLUMN "templateLanguage" TEXT,
  ADD COLUMN "templateParams" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
