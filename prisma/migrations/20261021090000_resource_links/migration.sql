-- Shared link library (Resources → Links)

CREATE TABLE "ResourceLinkFolder" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ResourceLinkFolder_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ResourceLinkFolder_name_key" ON "ResourceLinkFolder"("name");

CREATE TABLE "ResourceLink" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "description" TEXT,
    "folderId" TEXT,
    "createdBy" TEXT,
    "archivedAt" TIMESTAMP(3),
    "archivedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ResourceLink_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ResourceLink_folderId_idx" ON "ResourceLink"("folderId");
CREATE INDEX "ResourceLink_archivedAt_idx" ON "ResourceLink"("archivedAt");

ALTER TABLE "ResourceLink" ADD CONSTRAINT "ResourceLink_folderId_fkey"
    FOREIGN KEY ("folderId") REFERENCES "ResourceLinkFolder"("id") ON DELETE SET NULL ON UPDATE CASCADE;
