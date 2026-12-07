-- Additive: the tags a sheet puts on every lead the sheet check pushes for it.
ALTER TABLE "SheetCheckSource" ADD COLUMN "tags" TEXT[] DEFAULT ARRAY[]::TEXT[];
