/**
 * The shape of the shared link library — used by the server, the Resources
 * page and the send-time picker, with no DB imports so all three agree.
 *
 * The important part of this file is normalizeLinkUrl(). Everything else is
 * presentation.
 */

/**
 * Who may READ the library. Writing is narrower (leads.manage) and lives in
 * the routes.
 *
 * Declared here rather than in the route module: Next.js type-checks the
 * exports of a route file against its own list, so an extra named export
 * there fails the production build.
 */
export const READ_LINKS = ["messaging.send", "templates.view", "documents.operational"] as const;

export const LINK_NAME_MAX = 120;
export const LINK_DESCRIPTION_MAX = 500;
export const LINK_URL_MAX = 2000;
export const LINK_FOLDER_NAME_MAX = 60;

/** Where links nobody filed end up, and the one folder sorted last. */
export const OTHERS_LINK_FOLDER = "Others";

export interface ResourceLinkDTO {
  id: string;
  name: string;
  url: string;
  description: string | null;
  folderId: string | null;
  folderName: string | null;
  archivedAt: string | null;
  createdAt: string;
}

export interface LinkFolderDTO {
  id: string;
  name: string;
  /** Links filed in this folder that are not archived. */
  linkCount: number;
}

/**
 * A URL typed by a person into one we are willing to store, or null.
 *
 * This is a security boundary, not tidiness. A stored link is rendered into
 * an outgoing email as an `<a href>` and pasted into WhatsApp messages, so a
 * "javascript:" or "data:" URL here would be a stored XSS vector aimed at
 * whoever opens the message — and at our own staff, who see the same link in
 * the picker. Only http and https are allowed through, decided by the URL
 * parser rather than by a regex over the raw string, because the parser is
 * what the browser and the mail client will agree with.
 *
 * A bare "trewellness.in/offers" gets https:// rather than being refused:
 * that is how people type an address, and refusing it teaches them to paste
 * something they have not read. Anything the parser cannot make sense of is
 * refused rather than guessed at.
 */
export function normalizeLinkUrl(input: string): string | null {
  const raw = (input ?? "").trim();
  if (!raw || raw.length > LINK_URL_MAX) return null;

  // Whitespace inside a URL is never meaningful here and is the shape a
  // smuggled scheme takes ("java\nscript:alert(1)"), so it is rejected
  // outright rather than stripped.
  if (/\s/.test(raw)) return null;

  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  // A URL with no host ("https:///path") parses but points nowhere.
  if (!parsed.hostname || !parsed.hostname.includes(".")) return null;

  return parsed.toString();
}

/** Tidy a folder name typed by a person; empty becomes null. */
export function normalizeLinkFolderName(input: string | null | undefined): string | null {
  const cleaned = (input ?? "").replace(/\s+/g, " ").trim().slice(0, LINK_FOLDER_NAME_MAX);
  return cleaned || null;
}

/**
 * What goes into a WhatsApp message: the name on its own line, then the bare
 * URL. WhatsApp linkifies a bare URL and shows a preview card for it, which
 * it will not do for markdown or for a URL wrapped in punctuation — so the
 * URL ends the block with nothing after it.
 */
export function formatLinkForText(link: Pick<ResourceLinkDTO, "name" | "url">): string {
  return `${link.name}\n${link.url}`;
}

/**
 * What goes into an email: a real anchor, so it is clickable rather than a
 * wall of query string.
 *
 * The href is re-normalised rather than trusted, even though it was
 * normalised on the way in — this is the function whose output lands in an
 * email body, and a row written before that check existed (or by hand in
 * psql) must not be the thing that gets through. Returns the plain text form
 * when the stored URL no longer passes, so the link is visibly inert instead
 * of silently armed.
 */
export function formatLinkForHtml(link: Pick<ResourceLinkDTO, "name" | "url">): string {
  const safe = normalizeLinkUrl(link.url);
  const name = escapeHtml(link.name);
  if (!safe) return `${name} (${escapeHtml(link.url)})`;
  return `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${name}</a>`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface LinkGroup {
  /** The folder's name, or null for links nobody filed. */
  folder: string | null;
  links: ResourceLinkDTO[];
}

/**
 * Links grouped by folder for the picker, in the order the Links tab shows
 * them: folders A→Z, "Others" after them, unfiled last.
 *
 * Same ordering rule as the template picker, for the same reason — this is
 * read mid-message, and a list that reorders itself between channels costs
 * more than it saves.
 */
export function groupLinksByFolder(links: ResourceLinkDTO[]): LinkGroup[] {
  const groups = new Map<string, LinkGroup>();
  for (const l of links) {
    const key = l.folderName ?? "";
    const existing = groups.get(key);
    if (existing) existing.links.push(l);
    else groups.set(key, { folder: l.folderName, links: [l] });
  }
  const rank = (folder: string | null) => (folder === null ? 2 : folder === OTHERS_LINK_FOLDER ? 1 : 0);
  return [...groups.values()].sort((a, b) => {
    const d = rank(a.folder) - rank(b.folder);
    if (d !== 0) return d;
    return (a.folder ?? "").localeCompare(b.folder ?? "", undefined, { sensitivity: "base" });
  });
}

/** Free-text search over the fields a person would search by. */
export function matchesLinkQuery(link: ResourceLinkDTO, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [link.name, link.description ?? "", link.url, link.folderName ?? ""]
    .join(" ")
    .toLowerCase()
    .includes(q);
}
