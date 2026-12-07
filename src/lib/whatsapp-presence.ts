/**
 * Does this phone number have a WhatsApp account at all?
 *
 * The question the CRM could not answer before sending. Meta's Cloud API
 * offers no lookup, so a message to a landline or a number that never signed
 * up is accepted, queued, and only comes back later as error 131026 —
 * "Message Undeliverable" — by which time a rep has watched a template go out
 * and is waiting for a reply that cannot arrive.
 *
 * A QR-paired (Baileys) instance CAN be asked. The answer is about the
 * recipient, not about the line, so one connected instance can answer for a
 * message that will go out over the Cloud API number — which is the whole
 * point: the lines that can ask are not the line with the problem.
 *
 * Deliberately advisory. An unreachable gateway, a disconnected instance or
 * an unexpected response all return `null` ("we could not check") rather than
 * `false`, because a wrong "not on WhatsApp" would stop a rep contacting a
 * real lead — a worse failure than the one this prevents.
 */
import { prisma } from "./prisma";
import { logger } from "./logger";
import { checkNumbersOnWhatsApp } from "./whatsapp-admin";

/** null = could not check. */
export type WhatsAppPresence = boolean | null;

/**
 * How long an answer is trusted.
 *
 * Signing up for WhatsApp, or deleting the account, is a once-in-years event
 * for a given number, and the check costs a round trip to Evolution on a
 * thread that is opened over and over. A day is long enough to make the
 * common case free and short enough that a lead who installs WhatsApp after
 * enquiring is not written off for good.
 */
const TTL_MS = 24 * 60 * 60 * 1000;

const cache = new Map<string, { value: boolean; at: number }>();

/** Bare digits — the shape Evolution answers in, and a stable cache key. */
function digitsOf(phone: string): string {
  return phone.replace(/\D/g, "");
}

/** Which connected QR-paired instance to ask. Cloud API lines cannot answer. */
async function askableInstance(): Promise<string | null> {
  const number = await prisma.whatsAppNumber.findFirst({
    where: { integration: "baileys", status: "connected" },
    orderBy: { createdAt: "asc" },
    select: { instanceName: true },
  });
  return number?.instanceName ?? null;
}

/**
 * Whether `phone` is on WhatsApp — cached, and null when we could not find
 * out. Never throws: the caller is always a page that must render anyway.
 */
export async function isOnWhatsApp(phone: string | null | undefined): Promise<WhatsAppPresence> {
  const digits = digitsOf(phone ?? "");
  if (!digits) return null;

  const hit = cache.get(digits);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;

  try {
    const instanceName = await askableInstance();
    // Every line is Cloud API, or none is connected: nothing can be asked,
    // and saying so beats guessing.
    if (!instanceName) return null;

    const rows = await checkNumbersOnWhatsApp(instanceName, [digits]);
    // Matched on digits rather than taking rows[0]: Evolution normalises some
    // numbers (a Brazilian 9th digit, for one) and answering about a number
    // nobody asked about is worse than not answering.
    const row = rows.find((r) => r.number === digits);
    if (!row) return null;

    cache.set(digits, { value: row.exists, at: Date.now() });
    return row.exists;
  } catch (err) {
    logger.warn({ err, digits }, "whatsapp presence check failed");
    return null;
  }
}

/** Drops a cached answer — used after a send proves the cache wrong. */
export function forgetWhatsAppPresence(phone: string | null | undefined): void {
  const digits = digitsOf(phone ?? "");
  if (digits) cache.delete(digits);
}

/**
 * Records what a real send just proved, which beats any lookup: a delivered
 * message means the number is on WhatsApp, and a 131026 means it is not.
 */
export function rememberWhatsAppPresence(phone: string | null | undefined, exists: boolean): void {
  const digits = digitsOf(phone ?? "");
  if (digits) cache.set(digits, { value: exists, at: Date.now() });
}
