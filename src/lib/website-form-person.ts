import { prisma } from "./prisma";
import { plainlySameName, samePerson } from "./shared-contact";
import { parseLandingPageForm, parseWebsiteFormEmail, type WebsiteFormLead } from "./website-form-parser";
import { websiteFormFromSubject } from "./website-forms";

/**
 * Whose website form this is, when its phone or email is already on a card.
 *
 * One person can send the same form for two people from one phone or email, and
 * each needs a card and a lead. A name that merely differs from the card is not
 * enough here, unlike a screening form: most such cards are known by a WhatsApp
 * nickname. It takes an earlier form on the same contact naming somebody else.
 */
export type WebsiteFormPerson =
  /** Leave it to the usual phone/email match. */
  | { kind: "default" }
  /** A particular card, which that match might not pick. */
  | { kind: "card"; guestId: string }
  /** Somebody with no card yet, using this card's phone or email. */
  | { kind: "new"; owner: { id: string; fullName: string } };

const CARD = { id: true, fullName: true } as const;

export async function websiteFormPerson(form: Pick<WebsiteFormLead, "fullName" | "phone" | "email">): Promise<WebsiteFormPerson> {
  const contact = [...(form.phone ? [{ phone: form.phone }] : []), ...(form.email ? [{ email: form.email }] : [])];
  if (!contact.length) return { kind: "default" };
  const holders = await prisma.guest.findMany({ where: { OR: contact }, select: CARD });
  if (!holders.length) return { kind: "default" };
  // People already given their own card because they use a holder's contact.
  const household = await prisma.guest.findMany({
    where: { deletedAt: null, OR: holders.map((h) => ({ customFields: { path: ["sharedContactOf"], equals: h.id } })) },
    select: CARD,
  });
  const cards = [...holders, ...household];
  // With one holder, the usual match already lands on it.
  const use = (guestId: string): WebsiteFormPerson =>
    holders.length === 1 && guestId === holders[0].id ? { kind: "default" } : { kind: "card", guestId };

  const named =
    cards.find((c) => plainlySameName(c.fullName, form.fullName)) ?? cards.find((c) => samePerson(c.fullName, form.fullName));
  if (named) return use(named.id);

  const earlier = await earlierFormNames(cards.map((c) => c.id));
  if (!earlier.length) return { kind: "default" };
  const known = earlier.find((e) => samePerson(e.name, form.fullName));
  if (known) return use(known.guestId);
  return { kind: "new", owner: holders[0] };
}

/** The names on the website and screening forms these cards already hold. */
async function earlierFormNames(guestIds: string[]): Promise<{ guestId: string; name: string }[]> {
  const [records, mails] = await Promise.all([
    prisma.healthProfile.findMany({ where: { guestId: { in: guestIds } }, select: { guestId: true, subjectName: true } }),
    prisma.message.findMany({
      where: { guestId: { in: guestIds }, channel: "email", direction: "inbound" },
      select: { guestId: true, subject: true, body: true },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
  ]);
  const names: { guestId: string; name: string }[] = [];
  for (const r of records) if (r.subjectName?.trim()) names.push({ guestId: r.guestId, name: r.subjectName });
  for (const m of mails) {
    if (!m.guestId || !websiteFormFromSubject(m.subject)) continue;
    const parsed = parseLandingPageForm(m.subject, m.body) ?? parseWebsiteFormEmail(m.body);
    if (parsed) names.push({ guestId: m.guestId, name: parsed.fullName });
  }
  return names;
}
