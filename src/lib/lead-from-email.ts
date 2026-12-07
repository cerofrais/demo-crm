import { prisma } from "./prisma";
import { ApiError } from "./api";
import { logger } from "./logger";
import { parseFormEmail } from "./medical-form-parser";
import { reviveEnquiryIfDeleted } from "./enquiries";
import { resolveKnownSender, resolveMedicalFormGuest } from "./inbound-mail";

/**
 * "Create lead from this email" — for the email that arrived and never became a
 * card: a guest who filled in the form but whose submission was filed without a
 * lead, or a plain email from a guest nobody opened a card for.
 *
 * Before this, the only way to turn such an email into a lead was to forward it
 * again and hope the poller treated the copy as a new enquiry.
 *
 * IDEMPOTENT. Clicking twice, or two people clicking at once, never produces two
 * cards: an email already attached to a live lead returns that lead unchanged,
 * and everything below it goes through paths that look for an existing open lead
 * first (the form path finds the guest by phone; resolveKnownSender returns the
 * open one).
 *
 * A screening form is read as a form (the health record is already stored under
 * this email's Message-ID, so it is not written twice) and the person it NAMES
 * gets the card — which may be a different guest from the one the email was
 * filed on, on a shared phone. Any other email opens a lead for the guest it is
 * filed against. An existing lead is never moved or reassigned by this button.
 */
export interface LeadFromEmailResult {
  guestId: string;
  enquiryId: string;
  /** false when a live lead already existed and nothing was created. */
  created: boolean;
}

/**
 * The same, from the Guests directory: a guest with no lead has no card to open,
 * so use their most recent received email — a screening form if they sent one,
 * since that is the email that says they are coming.
 */
export async function createLeadFromLatestEmail(
  guestId: string,
  actor: { sub: string; name: string; role: string },
): Promise<LeadFromEmailResult> {
  const emails = await prisma.message.findMany({
    where: { guestId, channel: "email", direction: "inbound", deletedAt: null },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { id: true, subject: true, body: true },
  });
  if (!emails.length) throw new ApiError("BAD_REQUEST", "This guest has no received email to open a lead from", 400);
  const pick = emails.find((e) => parseFormEmail(e.subject, e.body)) ?? emails[0];
  return createLeadFromEmail(pick.id, actor);
}

export async function createLeadFromEmail(
  messageId: string,
  actor: { sub: string; name: string; role: string },
): Promise<LeadFromEmailResult> {
  const msg = await prisma.message.findUnique({
    where: { id: messageId },
    select: {
      id: true,
      channel: true,
      direction: true,
      deletedAt: true,
      subject: true,
      body: true,
      messageId: true,
      createdAt: true,
      fromEmail: true,
      guestId: true,
      enquiryId: true,
      guest: {
        select: {
          id: true,
          fullName: true,
          phone: true,
          deletedAt: true,
          enquiries: {
            orderBy: { lastActivityAt: "desc" },
            select: { id: true, stage: true, deletedAt: true },
          },
        },
      },
    },
  });
  if (!msg || msg.deletedAt) throw new ApiError("NOT_FOUND", "Email not found", 404);
  if (msg.channel !== "email" || msg.direction !== "inbound") {
    throw new ApiError("BAD_REQUEST", "A lead can only be opened from a received email", 400);
  }

  // Already on a live lead: nothing to do.
  if (msg.enquiryId) {
    const attached = await prisma.enquiry.findUnique({
      where: { id: msg.enquiryId },
      select: { id: true, guestId: true, stage: true, deletedAt: true },
    });
    if (attached && !attached.deletedAt && attached.stage !== "lost" && attached.stage !== "non_leads") {
      return { guestId: attached.guestId, enquiryId: attached.id, created: false };
    }
  }

  let outcome: { guestId: string; enquiryId?: string; needsReview: boolean; openedLead?: boolean };

  const submission = parseFormEmail(msg.subject, msg.body);
  if (submission) {
    outcome = await resolveMedicalFormGuest(submission, msg.messageId, { openLead: true, touchExistingLead: false, formDate: msg.createdAt });
  } else if (msg.guest) {
    if (msg.guest.deletedAt) throw new ApiError("BAD_REQUEST", "This guest was deleted — restore them first", 400);
    outcome = await resolveKnownSender(
      { id: msg.guest.id, fullName: msg.guest.fullName, phone: msg.guest.phone, enquiries: msg.guest.enquiries },
      msg.fromEmail ?? "",
      msg.subject,
    );
  } else {
    throw new ApiError("BAD_REQUEST", "This email is not linked to a guest", 400);
  }

  if (!outcome.enquiryId || outcome.needsReview) {
    throw new ApiError("LEAD_NOT_CREATED", "Could not open a lead from this email — it has been flagged for review.", 422);
  }

  // A lead that came back soft-deleted is brought back rather than left hidden.
  await reviveEnquiryIfDeleted(outcome.enquiryId).catch(() => {});

  // The email now belongs to the lead (and, on a shared phone, to the person it names).
  await prisma.message.update({
    where: { id: msg.id },
    data: { guestId: outcome.guestId, enquiryId: outcome.enquiryId, needsReview: false },
  });

  const created = outcome.openedLead ?? !msg.guest?.enquiries.some((e) => e.id === outcome.enquiryId);
  await prisma.activity.create({
    data: {
      enquiryId: outcome.enquiryId,
      guestId: outcome.guestId,
      actorSub: actor.sub,
      actorRole: actor.role,
      actorName: actor.name,
      actionType: "lead_from_email",
      metadata: { messageId: msg.id, subject: msg.subject ?? "", by: actor.name, created },
    },
  });
  logger.info({ messageId: msg.id, enquiryId: outcome.enquiryId, created }, "lead opened from an email");

  return { guestId: outcome.guestId, enquiryId: outcome.enquiryId, created };
}
