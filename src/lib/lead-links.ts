/**
 * The rules for joining leads that turn out to be the same person.
 *
 * Pure, so the refusals can be tested without a database — and so the dialog
 * and the API agree on the wording rather than each inventing their own.
 */
import type { EnquiryStage } from "@prisma/client";

/** Past this, a "group" is a sign something has gone wrong, not a family. */
export const MAX_LINKED_LEADS = 6;

export interface LinkableLead {
  id: string;
  guestName: string;
  guestPhone: string | null;
  stage: EnquiryStage;
  assignedToSub: string | null;
  assignedToName: string | null;
  linkGroupId: string | null;
  deletedAt?: string | Date | null;
}

export type LinkRefusal =
  | "same-lead"
  | "already-linked-together"
  | "deleted"
  | "too-many"
  | "missing";

export const LINK_REFUSAL_MESSAGE: Record<LinkRefusal, string> = {
  "same-lead": "That is the same lead.",
  "already-linked-together": "These leads are already linked.",
  deleted: "A deleted lead can't be linked. Restore it first.",
  "too-many": `Up to ${MAX_LINKED_LEADS} leads can be linked together.`,
  missing: "That lead no longer exists.",
};

/**
 * Why these leads may not be joined — null when they may.
 *
 * Linking two leads that are each already in a group MERGES the groups,
 * which is allowed and is the whole point: recognising the third number
 * should not force anyone to unpick the first link.
 */
export function checkLink(
  target: LinkableLead | null,
  others: LinkableLead[],
  /** Everything already in either group, for the size check. */
  existingGroupSize: number,
): LinkRefusal | null {
  if (!target) return "missing";
  if (target.deletedAt) return "deleted";
  if (!others.length) return "missing";

  for (const o of others) {
    if (o.id === target.id) return "same-lead";
    if (o.deletedAt) return "deleted";
  }
  const ids = new Set(others.map((o) => o.id));
  if (ids.size !== others.length) return "same-lead";

  const allInSameGroup =
    target.linkGroupId !== null && others.every((o) => o.linkGroupId === target.linkGroupId);
  if (allInSameGroup) return "already-linked-together";

  if (existingGroupSize > MAX_LINKED_LEADS) return "too-many";
  return null;
}

/**
 * The owners a linked set is split across, for the dialog's prompt.
 *
 * Unassigned is NOT an owner: a set where one lead is unassigned and the
 * rest belong to Prasanna is not "split between two people", it is one
 * person's with a loose end, and asking them to resolve a conflict that
 * does not exist trains them to click past the question that matters.
 */
export function ownersInSet(leads: LinkableLead[]): { sub: string; name: string }[] {
  const byId = new Map<string, string>();
  for (const l of leads) {
    if (l.assignedToSub) byId.set(l.assignedToSub, l.assignedToName ?? "Unknown");
  }
  return [...byId].map(([sub, name]) => ({ sub, name }));
}

/** True when the set needs somebody to choose who keeps it. */
export function needsOwnerDecision(leads: LinkableLead[]): boolean {
  return ownersInSet(leads).length > 1;
}

/**
 * Who a newly linked set should belong to when nobody has chosen.
 *
 * One owner among them wins, including over the unassigned ones — that is
 * the lead somebody is actually working. With none, it stays unassigned
 * rather than inventing an owner, which is what the unassigned queue is for.
 */
export function defaultOwner(leads: LinkableLead[]): { sub: string; name: string } | null {
  const owners = ownersInSet(leads);
  return owners.length === 1 ? owners[0] : null;
}

/**
 * The stages a linked set is spread across, in no particular order.
 *
 * Shown rather than resolved: linking does not drag anybody's lead forward,
 * because arriving in a stage is what raises its tasks and the set should
 * not fire three payment chases because one of them was already paid. The
 * NEXT move takes them all together.
 */
export function stagesInSet(leads: LinkableLead[]): EnquiryStage[] {
  return [...new Set(leads.map((l) => l.stage))];
}
