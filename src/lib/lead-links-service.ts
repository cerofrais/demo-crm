/**
 * Joining and separating linked leads.
 *
 * Every write here is one transaction: a half-linked set — some leads
 * pointing at the new group, some at the old — is worse than not linking at
 * all, because the stage propagation would then move an arbitrary subset.
 */
import { prisma } from "./prisma";
import { logger } from "./logger";
import {
  checkLink,
  defaultOwner,
  LINK_REFUSAL_MESSAGE,
  MAX_LINKED_LEADS,
  type LinkableLead,
} from "./lead-links";

export class LeadLinkError extends Error {}

const LEAD_SELECT = {
  id: true,
  stage: true,
  assignedToSub: true,
  assignedToName: true,
  linkGroupId: true,
  deletedAt: true,
  lastActivityAt: true,
  guest: { select: { id: true, fullName: true, phone: true } },
} as const;

type LeadRow = {
  id: string;
  stage: LinkableLead["stage"];
  assignedToSub: string | null;
  assignedToName: string | null;
  linkGroupId: string | null;
  deletedAt: Date | null;
  lastActivityAt: Date;
  guest: { id: string; fullName: string; phone: string | null };
};

export interface LinkedLeadDTO extends LinkableLead {
  guestId: string;
  lastActivityAt: string;
}

function toDTO(row: LeadRow): LinkedLeadDTO {
  return {
    id: row.id,
    guestId: row.guest.id,
    guestName: row.guest.fullName,
    guestPhone: row.guest.phone,
    stage: row.stage,
    assignedToSub: row.assignedToSub,
    assignedToName: row.assignedToName,
    linkGroupId: row.linkGroupId,
    deletedAt: row.deletedAt?.toISOString() ?? null,
    lastActivityAt: row.lastActivityAt.toISOString(),
  };
}

/**
 * Everyone linked to this lead, INCLUDING it, oldest activity last.
 *
 * Returns an empty array when the lead is not linked — the caller renders
 * nothing rather than a group of one.
 */
export async function linkedLeads(enquiryId: string): Promise<LinkedLeadDTO[]> {
  const lead = await prisma.enquiry.findUnique({
    where: { id: enquiryId },
    select: { linkGroupId: true },
  });
  if (!lead?.linkGroupId) return [];

  const rows = await prisma.enquiry.findMany({
    where: { linkGroupId: lead.linkGroupId, deletedAt: null },
    select: LEAD_SELECT,
    orderBy: { lastActivityAt: "desc" },
  });
  // A group that has lost all but one member is not a link any more. Left in
  // the database (harmless) but not reported as one, so the icon disappears
  // rather than opening a dialog listing a single lead.
  return rows.length > 1 ? rows.map(toDTO) : [];
}

/** Every lead in the same groups as these, for the size and owner checks. */
async function membersOfGroupsOf(ids: string[]): Promise<LeadRow[]> {
  const leads = await prisma.enquiry.findMany({
    where: { id: { in: ids } },
    select: { linkGroupId: true },
  });
  const groupIds = leads.map((l) => l.linkGroupId).filter((g): g is string => Boolean(g));
  if (!groupIds.length) return [];
  return prisma.enquiry.findMany({
    where: { linkGroupId: { in: groupIds }, deletedAt: null },
    select: LEAD_SELECT,
  });
}

/**
 * Join leads into one set, merging any groups they already belong to.
 *
 * `assignToSub` is applied to every member. Null means "leave them as they
 * are", which is only offered when they already agree — the API refuses a
 * link across two owners without a decision, because silently picking one
 * reassigns somebody's lead out from under them.
 */
export async function linkLeads(input: {
  enquiryId: string;
  withIds: string[];
  assignToSub?: string | null;
  actor: { sub: string; name: string; role: string };
}): Promise<LinkedLeadDTO[]> {
  const { enquiryId, withIds, actor } = input;

  const rows = await prisma.enquiry.findMany({
    where: { id: { in: [enquiryId, ...withIds] } },
    select: LEAD_SELECT,
  });
  const target = rows.find((r) => r.id === enquiryId) ?? null;
  const others = rows.filter((r) => r.id !== enquiryId);

  const existing = await membersOfGroupsOf([enquiryId, ...withIds]);
  const unionIds = new Set([enquiryId, ...withIds, ...existing.map((e) => e.id)]);

  const refusal = checkLink(
    target ? toDTO(target) : null,
    others.map(toDTO),
    unionIds.size,
  );
  if (refusal) throw new LeadLinkError(LINK_REFUSAL_MESSAGE[refusal]);
  if (withIds.length !== others.length) throw new LeadLinkError(LINK_REFUSAL_MESSAGE.missing);

  const all = [...rows, ...existing.filter((e) => !rows.some((r) => r.id === e.id))];
  const owner =
    input.assignToSub === undefined
      ? defaultOwner(all.map(toDTO))
      : input.assignToSub === null
        ? null
        : { sub: input.assignToSub, name: "" };

  // Resolved before the transaction: the display name belongs to the staff
  // profile, and reading it inside would hold the transaction open on a
  // lookup that has nothing to do with the write.
  let ownerName: string | null = null;
  if (owner?.sub) {
    const profile = await prisma.staffProfile.findUnique({
      where: { keycloakId: owner.sub },
      select: { displayName: true },
    });
    ownerName = profile?.displayName ?? all.find((a) => a.assignedToSub === owner.sub)?.assignedToName ?? null;
  }

  const groupId = await prisma.$transaction(async (tx) => {
    // Reuse the oldest group rather than minting a new one, so a set that
    // grows one lead at a time keeps the same identity.
    const reusable = all.map((a) => a.linkGroupId).filter((g): g is string => Boolean(g));
    const group =
      reusable.length > 0
        ? { id: reusable[0] }
        : await tx.leadLinkGroup.create({ data: { createdBy: actor.sub }, select: { id: true } });

    await tx.enquiry.updateMany({
      where: { id: { in: [...unionIds] } },
      data: {
        linkGroupId: group.id,
        ...(owner === null && input.assignToSub === null
          ? { assignedToSub: null, assignedToName: null }
          : owner
            ? { assignedToSub: owner.sub, assignedToName: ownerName }
            : {}),
      },
    });

    // Any group left with nothing in it after the merge.
    await tx.leadLinkGroup.deleteMany({
      where: { id: { in: reusable.filter((g) => g !== group.id) }, enquiries: { none: {} } },
    });

    return group.id;
  });

  // One activity row per lead, so each timeline says what happened to IT.
  const members = await prisma.enquiry.findMany({
    where: { linkGroupId: groupId, deletedAt: null },
    select: LEAD_SELECT,
  });
  await Promise.all(
    members.map((m) =>
      prisma.activity
        .create({
          data: {
            enquiryId: m.id,
            guestId: m.guest.id,
            actorSub: actor.sub,
            actorRole: actor.role,
            actorName: actor.name,
            actionType: "lead_linked",
            metadata: {
              groupId,
              with: members.filter((o) => o.id !== m.id).map((o) => o.guest.fullName),
              owner: ownerName,
            },
          },
        })
        .catch((err) => logger.error({ err, enquiryId: m.id }, "lead link: activity row failed")),
    ),
  );

  return members.sort((a, b) => +b.lastActivityAt - +a.lastActivityAt).map(toDTO);
}

/**
 * Take one lead out of its set. The others stay linked to each other, unless
 * that would leave a single lead — then the whole group goes, so nothing is
 * left pointing at a link that is not one.
 */
export async function unlinkLead(
  enquiryId: string,
  actor: { sub: string; name: string; role: string },
): Promise<void> {
  const lead = await prisma.enquiry.findUnique({
    where: { id: enquiryId },
    select: { linkGroupId: true, guestId: true },
  });
  if (!lead?.linkGroupId) throw new LeadLinkError("This lead isn't linked to anything.");
  const groupId = lead.linkGroupId;

  await prisma.$transaction(async (tx) => {
    await tx.enquiry.update({ where: { id: enquiryId }, data: { linkGroupId: null } });
    const left = await tx.enquiry.count({ where: { linkGroupId: groupId, deletedAt: null } });
    if (left <= 1) {
      await tx.enquiry.updateMany({ where: { linkGroupId: groupId }, data: { linkGroupId: null } });
      await tx.leadLinkGroup.delete({ where: { id: groupId } }).catch(() => null);
    }
  });

  await prisma.activity
    .create({
      data: {
        enquiryId,
        guestId: lead.guestId,
        actorSub: actor.sub,
        actorRole: actor.role,
        actorName: actor.name,
        actionType: "lead_unlinked",
        metadata: { groupId },
      },
    })
    .catch((err) => logger.error({ err, enquiryId }, "lead unlink: activity row failed"));
}

/**
 * Leads a person could link this one to — searched org-wide on name, phone
 * or email.
 *
 * Deliberately NOT scoped to the caller's own leads, for the same reason
 * /api/enquiries/check-existing is not: the whole point is a duplicate
 * sitting under a different rep, which an ownership-scoped list would never
 * show. Returns only what the dialog needs to identify a lead, since this is
 * reachable by anyone holding leads.link.
 */
export async function linkCandidates(query: string, excludeId: string): Promise<LinkedLeadDTO[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const rows = await prisma.enquiry.findMany({
    where: {
      id: { not: excludeId },
      deletedAt: null,
      guest: {
        OR: [
          { fullName: { contains: q, mode: "insensitive" } },
          { phone: { contains: q } },
          { email: { contains: q, mode: "insensitive" } },
        ],
      },
    },
    select: LEAD_SELECT,
    orderBy: { lastActivityAt: "desc" },
    take: MAX_LINKED_LEADS * 4,
  });
  return rows.map(toDTO);
}

/**
 * The other live leads linked to this one. Empty when it is not linked.
 *
 * Used by paths that move a lead WITHOUT going through applyStageTransition
 * — currently the Lost/Dead approval, which sets the stage, stamps lostAt
 * and clears tasks by hand.
 */
export async function linkedSiblings(
  enquiryId: string,
): Promise<{ id: string; guestId: string; stage: LinkableLead["stage"] }[]> {
  const lead = await prisma.enquiry.findUnique({
    where: { id: enquiryId },
    select: { linkGroupId: true },
  });
  if (!lead?.linkGroupId) return [];
  return prisma.enquiry.findMany({
    where: { linkGroupId: lead.linkGroupId, id: { not: enquiryId }, deletedAt: null },
    select: { id: true, guestId: true, stage: true },
  });
}
