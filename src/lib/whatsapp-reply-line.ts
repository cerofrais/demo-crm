/**
 * Which of our numbers a guest must be answered on.
 *
 * A guest who writes to the official Cloud API line is in a conversation with
 * THAT number: Meta holds the 24-hour window, the template rules and the
 * quality rating per number, and a reply from a QR-paired line shows them a
 * number they have never seen — which is also the pattern WhatsApp treats as
 * ban evasion when a business works the same contact from a second line.
 *
 * The rule was enforced only by the composer hiding its number picker, and it
 * had a hole precisely where it mattered: the picker lock required the rep to
 * be ALLOWED on the Cloud API line, so a rep without that permission had the
 * line filtered out, the lock disengaged, and an ordinary picker offered them
 * a different number. On 10 Oct that is how an enquiry that arrived on the 61
 * line was answered from 60.
 *
 * So it is decided here, server-side, from the one fact that cannot be
 * corrupted by our own mistakes.
 */
import type { WhatsAppNumber } from "@prisma/client";
import { prisma } from "./prisma";
import { normalizeOurNumber } from "./lead-assignment";

export interface ReplyLine {
  numberId: string | null;
  phoneNumber: string;
  integration: string;
  label: string;
  /**
   * Did the GUEST write to this line, or did we open it?
   *
   * Both lock the conversation to the line — that is about which number the
   * guest sees. Only the first opens it to staff who lack messaging.cloudApi,
   * because that permission is what reserves *starting* a conversation on the
   * official number for senior staff. An outreach somebody else sent and the
   * guest has not answered is still a conversation nobody has been invited
   * into.
   */
  guestWrote: boolean;
}

/**
 * The line the guest last WROTE to — not the line the thread last used.
 *
 * Anchoring on our own last message would be self-defeating: one reply from
 * the wrong number makes that number the "established" one, and the rule
 * quietly ratifies the mistake instead of catching the next one. What the
 * guest did is the fact worth trusting.
 *
 * Null when they have never written to us (an outbound-first conversation),
 * which leaves the choice of line open as before.
 */
export async function lastInboundLine(guestId: string): Promise<ReplyLine | null> {
  const inbound = await prisma.message.findFirst({
    where: { guestId, channel: "whatsapp", direction: "inbound" },
    orderBy: { createdAt: "desc" },
    select: { toEmail: true, mailboxId: true },
  });
  if (!inbound) return outboundCloudApiLine(guestId);

  // toEmail is our number on an inbound message. Older rows predate it being
  // recorded, so fall back to the instance the message arrived on.
  const byInstance = await prisma.whatsAppNumber.findFirst({
    where: { instanceName: inbound.mailboxId },
    select: { id: true, label: true, phoneNumber: true, integration: true },
  });
  const phone = normalizeOurNumber(inbound.toEmail) ?? normalizeOurNumber(byInstance?.phoneNumber);
  if (!phone) return null;

  // Keyed on the PHONE, never the row id: a QR-paired line gets a fresh row
  // every time it re-pairs, and this deployment has had twelve rows for three
  // real numbers. The number is what the guest sees and what Meta scopes to.
  const current =
    (await prisma.whatsAppNumber.findFirst({
      where: { phoneNumber: phone },
      orderBy: { createdAt: "desc" },
      select: { id: true, label: true, phoneNumber: true, integration: true },
    })) ?? byInstance;

  return {
    numberId: current?.id ?? null,
    phoneNumber: phone,
    integration: current?.integration ?? "baileys",
    label: current?.label ?? phone,
    guestWrote: true,
  };
}

/**
 * The fallback when the guest has never written: the official line we opened
 * the conversation ON, if we did.
 *
 * An outbound-first conversation on the Cloud API number needs the same
 * protection as one the guest started. The guest has seen that number and
 * replied to nothing yet; answering their eventual reply from a QR-paired
 * line shows them a stranger, and WhatsApp reads a business working one
 * contact from two numbers the same way whoever spoke first.
 *
 * Only the Cloud API line is looked for. A conversation we opened on a
 * QR-paired number stays as loose as it has always been — the composer warns
 * about switching and that is all it should do.
 */
async function outboundCloudApiLine(guestId: string): Promise<ReplyLine | null> {
  const cloud = await prisma.whatsAppNumber.findFirst({
    where: { integration: "cloud_api", phoneNumber: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { id: true, label: true, phoneNumber: true, integration: true },
  });
  if (!cloud?.phoneNumber) return null;

  const sent = await prisma.message.findFirst({
    where: { guestId, channel: "whatsapp", direction: "outbound", fromEmail: cloud.phoneNumber },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (!sent) return null;

  return {
    numberId: cloud.id,
    phoneNumber: cloud.phoneNumber,
    integration: cloud.integration,
    label: cloud.label,
    guestWrote: false,
  };
}

/**
 * Why a send from `chosen` must be refused — null when it may go ahead, and
 * always null for an admin, who may move a conversation deliberately.
 *
 * Only the Cloud API line is locked this hard. On a QR-paired line, replying
 * from another number is untidy and the composer warns about it; on the
 * official line it breaks Meta's own model of the conversation, so it is a
 * refusal rather than a warning.
 *
 * Pure, so the rule is testable without a database.
 */
export function replyLineProblem(
  mustUse: Pick<ReplyLine, "phoneNumber" | "integration" | "label"> | null,
  chosen: Pick<WhatsAppNumber, "phoneNumber" | "integration">,
  /**
   * An admin may switch lines on a locked conversation; nobody else may.
   *
   * The lock exists because a rep answering from a second number shows the
   * guest someone they have never heard from and splits the thread — a
   * mistake, not a decision. An admin moving a conversation deliberately is
   * a decision, and they are the ones who have to fix it when a line goes
   * down or a number is retired. Leaving them locked out meant the only
   * people who could put a conversation right were the only people
   * forbidden from doing it.
   */
  opts: { isAdmin?: boolean } = {},
): string | null {
  if (opts.isAdmin) return null;
  if (!mustUse || mustUse.integration !== "cloud_api") return null;
  const want = normalizeOurNumber(mustUse.phoneNumber);
  const got = normalizeOurNumber(chosen.phoneNumber);
  if (want && got && want === got) return null;
  return `This guest wrote to ${mustUse.label} (${mustUse.phoneNumber}), the official WhatsApp number — replies have to go back from it, not from another line.`;
}

/**
 * May this send use the Cloud API line without holding messaging.cloudApi?
 *
 * Yes when it is a REPLY on the line the guest themselves wrote to. The
 * permission exists to keep outbound-first use of the official number with
 * senior staff; it was never meant to push a rep answering a guest onto a
 * different line, which is the one outcome worse than letting them use it.
 *
 * `guestWrote` is the whole distinction. Without it this also opened the line
 * to a thread SOMEBODY ELSE had opened outbound and the guest had never
 * answered — which is not a reply, it is joining in on an outreach, and
 * outside the 24-hour window it could only go out as a marketing template.
 * That is precisely what the permission reserves for senior staff.
 */
export function isReplyOnGuestsOwnLine(
  mustUse: Pick<ReplyLine, "phoneNumber" | "integration" | "guestWrote"> | null,
  chosen: Pick<WhatsAppNumber, "phoneNumber" | "integration">,
): boolean {
  if (!mustUse?.guestWrote || mustUse.integration !== "cloud_api" || chosen.integration !== "cloud_api") {
    return false;
  }
  const want = normalizeOurNumber(mustUse.phoneNumber);
  const got = normalizeOurNumber(chosen.phoneNumber);
  return Boolean(want && got && want === got);
}
