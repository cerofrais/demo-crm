/**
 * Database access for the shared link library. Mirrors
 * message-templates-service.ts, which is the feature this one is modelled on.
 */
import { prisma } from "./prisma";
import {
  normalizeLinkFolderName,
  normalizeLinkUrl,
  OTHERS_LINK_FOLDER,
  type LinkFolderDTO,
  type ResourceLinkDTO,
} from "./resource-links";

export class LinkError extends Error {}

const WITH_FOLDER = { folderRef: { select: { id: true, name: true } } } as const;

type LinkRow = {
  id: string;
  name: string;
  url: string;
  description: string | null;
  folderId: string | null;
  archivedAt: Date | null;
  createdAt: Date;
  folderRef: { id: string; name: string } | null;
};

function toDTO(row: LinkRow): ResourceLinkDTO {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    description: row.description,
    folderId: row.folderId,
    folderName: row.folderRef?.name ?? null,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Archived links are left out unless asked for — only the Links tab asks, so
 * no picker ever offers a retired link.
 */
export async function listResourceLinks(
  opts: { includeArchived?: boolean } = {},
): Promise<ResourceLinkDTO[]> {
  const rows = await prisma.resourceLink.findMany({
    where: opts.includeArchived ? {} : { archivedAt: null },
    include: WITH_FOLDER,
    orderBy: [{ name: "asc" }],
  });
  return rows.map(toDTO);
}

export async function createResourceLink(input: {
  name: string;
  url: string;
  description?: string | null;
  folderId?: string | null;
  createdBy?: string | null;
}): Promise<ResourceLinkDTO> {
  // Re-checked here rather than trusted from the route: this is the only
  // door into the table, and the scheme check is what keeps a
  // "javascript:" URL out of an outgoing email.
  const url = normalizeLinkUrl(input.url);
  if (!url) throw new LinkError("Enter a web address starting with http:// or https://");

  const name = input.name.trim();
  if (!name) throw new LinkError("Give the link a name.");

  const row = await prisma.resourceLink.create({
    data: {
      name,
      url,
      description: input.description?.trim() || null,
      folderId: input.folderId ?? null,
      createdBy: input.createdBy ?? null,
    },
    include: WITH_FOLDER,
  });
  return toDTO(row);
}

export async function updateResourceLink(
  id: string,
  input: { name?: string; url?: string; description?: string | null; folderId?: string | null },
): Promise<ResourceLinkDTO> {
  const data: Record<string, unknown> = {};

  if (input.url !== undefined) {
    const url = normalizeLinkUrl(input.url);
    if (!url) throw new LinkError("Enter a web address starting with http:// or https://");
    data.url = url;
  }
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (!name) throw new LinkError("Give the link a name.");
    data.name = name;
  }
  if (input.description !== undefined) data.description = input.description?.trim() || null;
  if (input.folderId !== undefined) data.folderId = input.folderId;

  const row = await prisma.resourceLink.update({ where: { id }, data, include: WITH_FOLDER });
  return toDTO(row);
}

/**
 * Archive rather than delete — a retired campaign page comes back without
 * being retyped, and anything already sent still makes sense next to it.
 */
export async function archiveResourceLink(id: string, by: string): Promise<ResourceLinkDTO> {
  const row = await prisma.resourceLink.update({
    where: { id },
    data: { archivedAt: new Date(), archivedBy: by },
    include: WITH_FOLDER,
  });
  return toDTO(row);
}

export async function restoreResourceLink(id: string): Promise<ResourceLinkDTO> {
  const row = await prisma.resourceLink.update({
    where: { id },
    data: { archivedAt: null, archivedBy: null },
    include: WITH_FOLDER,
  });
  return toDTO(row);
}

export async function listLinkFolders(): Promise<LinkFolderDTO[]> {
  const rows = await prisma.resourceLinkFolder.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true, _count: { select: { links: { where: { archivedAt: null } } } } },
  });
  const dtos = rows.map((r) => ({ id: r.id, name: r.name, linkCount: r._count.links }));
  // "Others" is where unfiled links ended up, so it belongs at the bottom of
  // the list rather than in the middle of it under O.
  return dtos.sort((a, b) => {
    if (a.name === OTHERS_LINK_FOLDER) return 1;
    if (b.name === OTHERS_LINK_FOLDER) return -1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
}

export async function createLinkFolder(input: { name: string; createdBy?: string | null }) {
  const name = normalizeLinkFolderName(input.name);
  if (!name) throw new LinkError("Give the folder a name.");
  const clash = await prisma.resourceLinkFolder.findFirst({
    where: { name: { equals: name, mode: "insensitive" } },
    select: { id: true },
  });
  if (clash) throw new LinkError(`There is already a folder called "${name}".`);
  return prisma.resourceLinkFolder.create({
    data: { name, createdBy: input.createdBy ?? null },
    select: { id: true, name: true },
  });
}

export async function renameLinkFolder(id: string, rawName: string) {
  const name = normalizeLinkFolderName(rawName);
  if (!name) throw new LinkError("Give the folder a name.");
  const clash = await prisma.resourceLinkFolder.findFirst({
    where: { name: { equals: name, mode: "insensitive" }, id: { not: id } },
    select: { id: true },
  });
  if (clash) throw new LinkError(`There is already a folder called "${name}".`);
  return prisma.resourceLinkFolder.update({ where: { id }, data: { name }, select: { id: true, name: true } });
}

/**
 * Deleting a folder never deletes its links — the schema's onDelete: SetNull
 * unfiles them instead. Losing a folder is an organising mistake; losing the
 * links in it would be a real one, and nothing on screen would say where
 * they went.
 */
export async function deleteLinkFolder(id: string): Promise<{ unfiled: number }> {
  const unfiled = await prisma.resourceLink.count({ where: { folderId: id } });
  await prisma.resourceLinkFolder.delete({ where: { id } });
  return { unfiled };
}
