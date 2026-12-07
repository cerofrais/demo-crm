import { ImapFlow } from "imapflow";
import { simpleParser, type ParsedMail } from "mailparser";
import { prisma } from "./prisma";
import { logger } from "./logger";
import { createEnquiry, resolveAutoAssignee } from "./enquiry-service";
import { reviveEnquiryIfDeleted } from "./enquiries";
import { reviveGuestIfDeleted } from "./guest-revive";
import { duplicatePollMailboxes, pollableMailboxes, type MailboxConfig } from "./mailboxes";
import {
  formatWebsiteFormNotes,
  parseLandingPageForm,
  parseWebsiteFormEmail,
  parseFormDate,
  type WebsiteFormLead,
} from "./website-form-parser";
import { websiteFormFromSubject } from "./website-forms";
import { websiteFormPerson } from "./website-form-person";
import { ageToDateOfBirth } from "./utils";
import { packageTag } from "./lead-tags";
import { formatUtmNote, parseUtm, utmTags } from "./utm";
import { routeMedicalForm } from "./lead-assignment";
import { reassignTasksForEnquiry } from "./tasks";
import {
  formatMedicalFormNotes,
  isReplySubject,
  parseFormEmail,
  type MedicalFormSubmission,
  formLeadSource,
} from "./medical-form-parser";
import { createHealthRecordFromForm } from "./health-ingest";
import { cardGender, formFill, statedAgeData } from "./form-person";
import { maybeSendWelcomeEmail } from "./welcome-email";
import { maybeSendEmailAutoReply } from "./email-autoreply";
import { applyEmailAutoTags } from "./email-auto-tag";
import { realAttachmentNames } from "./email-attachments";
import { applyReplyTag } from "./reply-tag";
import { createDoctorReviewTask } from "./tasks";
import { syncEnquiryTags } from "./tags-service";
import { isAnotherPersonsForm, plainlySameName, samePerson } from "./shared-contact";

/**
 * How a screening form is taken in. The live poller uses the defaults; the
 * historical import (scripts/import-form-emails.ts) and the repair scripts pass
 * their own, because an old form must not behave like one that just arrived.
 */
export interface FormIntakeOptions {
  /** The day the form was sent, which dates the age it states. Default: today
   *  for a new form; unknown for history. */
  formDate?: Date;
  /**
   * false: file the form as a health record on the person's guest record and
   * open NO lead. For forms older than the cutoff (see form-cutoff.ts), which
   * belong in the health record but not on the board.
   * Default true.
   */
  openLead?: boolean;
  /**
   * true: the form is history. A lead it opens is not announced with a
   * doctor-review task, and a lead that already exists is left exactly where it
   * is — no stage move, no hand-over — because the guest may have stayed months
   * ago and dragging their card back to Doctor Consultation would undo real
   * progress. Default false.
   */
  historical?: boolean;
  /**
   * Whether a lead that already exists may be moved to Doctor Consultation and
   * handed to the form team. Default: yes for a form that has just arrived, no
   * for history. The "Create lead from this email" button turns it off: a person
   * clicking it wants a card to exist, not somebody else's moved.
   */
  touchExistingLead?: boolean;
}

/** What resolveMedicalFormGuest did, beyond which guest and lead the form belongs to. */
export interface FormIntakeResult {
  guestId: string;
  enquiryId?: string;
  needsReview: boolean;
  welcomeTo?: string | null;
  /** This form opened the lead (rather than joining one that already existed). */
  openedLead?: boolean;
}

/**
 * Inbound email → conversations + leads.
 *
 * Polls each configured mailbox over IMAP, threads replies back to the right
 * guest, and (for the sales mailbox) auto-creates a lead for unknown senders.
 * Never marks messages read — a per-mailbox UID cursor (MailboxState) tracks
 * progress so staff can still read the inbox directly.
 */

function normalizeRefs(refs: ParsedMail["references"]): string[] {
  if (!refs) return [];
  return Array.isArray(refs) ? refs : [refs];
}

function htmlToText(html?: string): string {
  if (!html) return "";
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * trewellness.in's contact-form notification emails always arrive
 * hello@trewellness.in -> hello@trewellness.in (the site's mailer sends "as"
 * its own recipient) — the real customer's contact info only ever appears in
 * the body. Using the SMTP From header here would attach every single form
 * submission, from every different customer, to one "hello@trewellness.in"
 * guest record. createEnquiry() still does its normal returning-guest
 * recognition (by the extracted phone/email), so a repeat submission from
 * the same customer correctly reuses their guest record instead of the
 * inbox's. The exception is a second person using that phone or email, who
 * gets a card and a lead of their own (see websiteFormPerson).
 */
async function resolveWebsiteFormLead(
  form: WebsiteFormLead,
  subject: string | null | undefined,
): Promise<{ guestId: string; enquiryId?: string; needsReview: boolean; welcomeTo?: string | null }> {
  // The campaign the lead came in on, read off the form's own Page URL.
  // A short canonical tag so the card is filterable (the raw campaign string
  // is far too long to tag — see utm.ts), and the string itself appended to
  // the notes verbatim, which is what reconciling spend against Google Ads
  // actually needs.
  const utm = parseUtm(form.pageUrl);
  const utmNote = formatUtmNote(utm);
  const formNote = formatWebsiteFormNotes(form);
  const note = [formNote, utmNote].filter(Boolean).join("\n") || undefined;
  // "Package Preference: Mini Detox" -> a package:mini-detox tag on the card,
  // so it's filterable/visible at a glance instead of buried in intake notes
  // (where it still appears, alongside the fields that have no column).
  const pkgTag = form.package ? packageTag(form.package) : null;
  const tags = [...(pkgTag ? [pkgTag] : []), ...utmTags(utm)];
  // Only a parseable date reaches the column; anything else ("flexible",
  // "mid-August") stays in the notes rather than being guessed at.
  const checkIn = form.checkinDate ? parseFormDate(form.checkinDate) : null;
  let forGuestId: string | undefined;
  try {
    const person = await websiteFormPerson(form);
    let email = form.email ?? undefined;
    let sharedNote: string | undefined;
    if (person.kind !== "default") {
      // An address another card holds stays there: it is unique.
      email = await emailFreeForNewGuest(form.email);
      if (person.kind === "card") forGuestId = person.guestId;
      else {
        forGuestId = await createSharedContactGuest(person.owner.id, form, email);
        sharedNote = `Uses the same phone number or email address as ${person.owner.fullName}, who has their own card. Check that this is not the same person under another name.`;
      }
    }
    const result = await createEnquiry({
      fullName: form.fullName,
      forGuestId,
      phone: form.phone ?? undefined,
      email,
      city: form.city ?? undefined,
      gender: form.gender,
      businessName: form.businessName ?? undefined,
      businessRole: form.businessRole ?? undefined,
      source: "website_form",
      websiteForm: websiteFormFromSubject(subject),
      preferredCheckIn: checkIn,
      // Self-reported, not a real DOB — only ever backfills a guest that has
      // none yet (see createEnquiry), so a more precise DOB from elsewhere
      // (e.g. the medical screening form) is never clobbered by this.
      dateOfBirth: form.age != null ? ageToDateOfBirth(form.age) : undefined,
      enquiryTags: tags.length ? tags : undefined,
      // A programme landing page ("Sleep Restoration") is effectively its own
      // campaign — labelled so its leads can be filtered, routed and
      // reported on like any ad campaign's.
      campaignLabel: form.program ?? undefined,
      note: [sharedNote, note].filter(Boolean).join("\n") || undefined,
    });
    return {
      guestId: result.enquiry.guest.id,
      enquiryId: result.enquiry.id,
      needsReview: false,
      // Welcome only for a guest this submission genuinely CREATED — a
      // returning guest (matched by phone or email) has been written to
      // before and shouldn't get an onboarding email again.
      // `email` is empty for a second person using an address already written to.
      welcomeTo: result.returning.isReturning ? null : email ?? null,
    };
  } catch (err) {
    logger.error({ err, email: form.email }, "website-form auto-enquiry failed; falling back to guest-only capture");
    if (forGuestId) return { guestId: forGuestId, needsReview: true };
    const guest = form.email
      ? await prisma.guest.upsert({
          where: { email: form.email },
          update: {},
          create: { fullName: form.fullName, gender: form.gender, email: form.email, phone: form.phone ?? undefined },
          select: { id: true },
        })
      : await prisma.guest.create({
          data: { fullName: form.fullName, gender: form.gender, phone: form.phone ?? undefined },
          select: { id: true },
        });
    return { guestId: guest.id, needsReview: true };
  }
}


/** A card for a second person using `ownerId`'s phone or email. It takes
 *  whichever of the two nobody holds, and points back at the owner. */
async function createSharedContactGuest(ownerId: string, form: WebsiteFormLead, email: string | undefined): Promise<string> {
  const phoneHeld = form.phone ? await prisma.guest.findFirst({ where: { phone: form.phone }, select: { id: true } }) : null;
  const guest = await prisma.guest.create({
    data: {
      fullName: form.fullName,
      phone: phoneHeld ? undefined : form.phone ?? undefined,
      email,
      city: form.city ?? undefined,
      gender: form.gender,
      customFields: { sharedContactOf: ownerId, ...(phoneHeld ? { sharedPhone: form.phone! } : {}) },
    },
    select: { id: true },
  });
  return guest.id;
}

/**
 * Stages at or past the doctor's desk. A screening form arriving for a lead
 * already in one of these must not drag it backwards — a guest who has
 * already paid or checked in can still submit (or re-submit) the form, and
 * pulling their card back to Doctor Consultation would undo real progress and
 * re-raise a review the doctor has already given.
 */
const AT_OR_PAST_DOCTOR = new Set([
  "doctor_consultation",
  "payment_received",
  "booking_confirmed",
  "converted",
]);

/** Whether a screening form arriving for a lead in `stage` should move it to
 *  Doctor Consultation. Exported for the tests — the rule is the whole
 *  feature, and getting it wrong either strands a form or rewinds a booking. */
export function shouldMoveToDoctorConsultation(stage: string): boolean {
  return !AT_OR_PAST_DOCTOR.has(stage);
}

/**
 * Move a returning guest's existing lead to Doctor Consultation on receipt of
 * their medical screening form.
 *
 * The form is the input the doctor is waiting on, so its arrival is exactly
 * the moment the card belongs in that column. Before this it stayed wherever
 * it was and someone had to notice the email and drag it across.
 *
 * Deliberately moves a lead out of Lost and Staff too: submitting the
 * pre-booking screening form is about the strongest intent signal there is,
 * and a re-engaging guest sitting in Lost is precisely the one nobody is
 * looking at.
 *
 * Carries the same side effects as a manual move (lib/../stage/route.ts) —
 * the stage_change timeline entry, the doctor-review task, and a tag re-sync
 * — so a lead that lands here automatically is indistinguishable from one
 * dragged across by hand. createDoctorReviewTask is itself idempotent: a
 * second form submission won't raise a second review.
 */
// Exported for scripts/backfill-screening-form-doctor-stage.ts, so a lead
// moved after the fact takes the identical path — same guards, same
// stage_change entry, same doctor-review task — as one moved on arrival.
export async function moveToDoctorConsultation(
  lead: { id: string; stage: string; deletedAt: Date | null },
  guestId: string,
  guestName: string,
  opts: { task?: boolean } = {},
): Promise<void> {
  if (!shouldMoveToDoctorConsultation(lead.stage)) return;

  // The guest is revived above; their ticket has to come back with them or
  // the move writes to a card nobody can see.
  if (lead.deletedAt) await reviveEnquiryIfDeleted(lead.id);

  await prisma.enquiry.update({
    where: { id: lead.id },
    data: {
      stage: "doctor_consultation",
      lastActivityAt: new Date(),
      // Same as the manual path: leaving Lost clears the timestamp that put
      // it there, so the dead-lead sweep doesn't re-collect it.
      ...(lead.stage === "lost" ? { lostAt: null } : {}),
    },
  });

  await prisma.activity.create({
    data: {
      enquiryId: lead.id,
      guestId,
      actorSub: "inbound-mail",
      actorRole: "system",
      actorName: "Medical screening form",
      actionType: "stage_change",
      metadata: { from: lead.stage, to: "doctor_consultation" },
    },
  });

  if (opts.task !== false) await createDoctorReviewTask(lead.id, guestName, "inbound-mail");
  await syncEnquiryTags(lead.id);

  logger.info(
    { enquiryId: lead.id, from: lead.stage },
    "medical-form: moved existing lead to doctor consultation",
  );
}

/**
 * "Pre-Booking Guest Medical Screening Form" submission — a genuinely
 * different shape from every other inbound email this poller handles: it
 * exists purely to fill in a guest's health record, not to open a fresh
 * conversation. Matched by phone (the form's own "Mobile Number" field, not
 * the SMTP envelope — same reasoning as resolveWebsiteFormLead: the site's
 * mailer sends every submission "as" hello@trewellness.in).
 *
 * An existing guest who already has a lead is not given a second one for this
 * — their health record (backfilled, never overwritten — see health-ingest.ts)
 * and demographic gaps are filled, and the email attaches to that lead so it
 * is visible in its timeline. A new lead opens when the phone is genuinely
 * new, AND when the guest is on file but has no enquiry of any kind (an
 * imported or past guest): the form is the strongest sign they are about to
 * arrive, and without a lead they never reach the board at all. Seven forms in
 * one week were filed against such guests and no card was ever created.
 *
 * EITHER WAY the lead ends up in Doctor Consultation: this form is the input
 * the doctor waits on, and whether the number is one we have seen before has
 * no bearing on that. See moveToDoctorConsultation.
 */
/**
 * The form's email address, but only when no OTHER guest already owns it.
 *
 * Guest.email is unique. A screening form filled in on a relative's or an
 * assistant's address collides with whoever holds it, and BOTH create paths
 * below used to pass the address through regardless — so the insert died on
 * P2002 and the whole submission, health answers included, was dropped.
 * Four real forms were lost this way (Uma Srikonda, Lala Atasi Roy, Shirley
 * Seah, and Archana Purini's second number).
 *
 * The phone is the identity on a screening form, so the address is what
 * gives way: the guest is created without it rather than not at all.
 */
async function emailFreeForNewGuest(email: string | null): Promise<string | undefined> {
  if (!email) return undefined;
  const owner = await prisma.guest.findFirst({ where: { email }, select: { id: true } });
  if (!owner) return email;
  logger.warn({ email }, "medical-form: email already belongs to another guest — creating without it");
  return undefined;
}

/**
 * Hand a lead to whoever the pre-arrival rule names, when it says to.
 *
 * A form means the guest is nearly here and the work becomes Front Office's.
 * But taking a card off the rep who has been talking to them is a real
 * intervention, so it only happens when an admin has ticked that box — the
 * rule with the box unticked still routes NEW leads from forms, and leaves
 * everything already owned exactly where it is.
 */
async function handOverToFormTeam(enquiryId: string, guestId: string): Promise<void> {
  const routing = await routeMedicalForm();
  if (!routing.assignee || !routing.reassignExisting) return;

  const lead = await prisma.enquiry.findUnique({
    where: { id: enquiryId },
    select: { assignedToSub: true, assignedToName: true },
  });
  if (!lead || lead.assignedToSub === routing.assignee.sub) return;

  await prisma.enquiry.update({
    where: { id: enquiryId },
    data: { assignedToSub: routing.assignee.sub, assignedToName: routing.assignee.name },
  });
  // The lead's own open follow-ups go with it; a task left pointing at the
  // previous owner is how a chase gets dropped.
  await reassignTasksForEnquiry(enquiryId, routing.assignee.sub);
  await prisma.activity.create({
    data: {
      enquiryId,
      guestId,
      actorSub: "inbound-mail",
      actorRole: "system",
      actorName: "Pre-arrival form",
      actionType: "assign",
      metadata: { from: lead.assignedToName ?? "Unassigned", to: routing.assignee.name },
    },
  });
}

const formDateOf = (opts: FormIntakeOptions) => opts.formDate ?? (opts.historical ? null : new Date());

/** Names compared loosely: case, spacing and punctuation do not count. */
const sameName = (a: string, b: string) =>
  a.toLowerCase().replace(/[^a-z]/g, "") === b.toLowerCase().replace(/[^a-z]/g, "");

/**
 * Open a lead for a screening form: notes, a usable email, the pre-arrival
 * assignment rule, then createEnquiry — which reuses the guest if the phone is
 * already on file — and the date of birth. Shared by the brand-new-phone path
 * and the known-guest-with-no-enquiry path so the two cannot drift apart.
 *
 * `guestOnFile` is the existing guest's name when there is one. A family often
 * shares a phone, so the form can name somebody other than the guest the phone
 * resolves to; the lead belongs to the guest, so the form's own name goes in
 * the notes where whoever picks the card up will see it.
 */
// Exported for scripts/backfill-screening-form-leads.ts, so a lead opened after the
// fact is built exactly as the live path builds it.
//
// `sharesContactWith` is the guest who owns the phone when the form is for a
// DIFFERENT person on that number (see shared-contact.ts). The new guest is then
// created without it — it is unique and already the owner's — and the card says
// whose number it is. The form's email goes to the new guest unless some card
// already holds it.
export async function createFormLead(
  contact: MedicalFormSubmission["contact"],
  phone: string,
  guestOnFile?: string,
  sharesContactWith?: { fullName: string },
  formDate: Date | null = new Date(),
) {
  const usableEmail = await emailFreeForNewGuest(contact.email);
  const notes = [
    sharesContactWith
      ? `Shares the phone number ${phone} with ${sharesContactWith.fullName}, who has their own card. Check that this is not the same person under another name.`
      : undefined,
    sharesContactWith && contact.email && !usableEmail
      ? `The email address on the form, ${contact.email}, is already on another card.`
      : undefined,
    guestOnFile && !sameName(guestOnFile, contact.fullName)
      ? `Screening form filled in for ${contact.fullName} (the guest on file for this number is ${guestOnFile})`
      : undefined,
    formatMedicalFormNotes(contact),
  ].filter(Boolean);
  const gender = cardGender(contact.gender);
  // A pre-arrival form is Front Office's job, not the Incoming Email pool's —
  // see the medical_form rule on the Lead Assignment page. Unset, this is
  // null and the lead routes exactly as it did before.
  const routing = await routeMedicalForm().catch((err) => {
    logger.warn({ err }, "medical-form: assignment rule lookup failed");
    return { assignee: null, reassignExisting: false };
  });
  const result = await createEnquiry({
    fullName: contact.fullName,
    phone: sharesContactWith ? undefined : phone,
    email: usableEmail,
    city: contact.city ?? undefined,
    gender,
    source: formLeadSource(contact),
    assignedTo: routing.assignee ?? undefined,
    note: notes.length ? notes.join("\n") : undefined,
  });
  const born = {
    ...(contact.dateOfBirth ? { dateOfBirth: new Date(contact.dateOfBirth) } : {}),
    ...statedAgeData(contact, formDate),
  };
  if (Object.keys(born).length) {
    await prisma.guest.update({
      where: { id: result.enquiry.guest.id },
      data: born,
    }).catch((err) => logger.error({ err }, "medical-form: dateOfBirth backfill failed"));
  }
  return { result, usableEmail };
}

/**
 * A screening form for a different person on a shared phone: a guest and a
 * lead of their own, in Doctor Consultation, carrying a pointer back to the
 * guest who owns the number.
 *
 * The pointer (customFields.sharedContactOf) is what lets that person's NEXT
 * form find the same card instead of opening a third — see resolveMedicalFormGuest.
 * Exported for scripts/split-shared-contact-form.ts, which repairs a form that
 * was filed on the owner's card before this existed.
 *
 * With `openLead: false` only the guest is created — a person who filled in a
 * form before the lead cutoff still needs their own record to hold their health
 * answers, but not a card on the board.
 */
export async function openLeadForSharedContact(
  owner: { id: string; fullName: string },
  contact: MedicalFormSubmission["contact"],
  phone: string,
  opts: FormIntakeOptions = {},
): Promise<{ guestId: string; enquiryId?: string }> {
  if (opts.openLead === false) {
    const guest = await prisma.guest.create({
      data: {
        fullName: contact.fullName,
        email: await emailFreeForNewGuest(contact.email),
        city: contact.city ?? undefined,
        gender: cardGender(contact.gender),
        dateOfBirth: contact.dateOfBirth ? new Date(contact.dateOfBirth) : undefined,
        ...statedAgeData(contact, formDateOf(opts)),
        customFields: { sharedContactOf: owner.id, sharedPhone: phone },
      },
      select: { id: true },
    });
    return { guestId: guest.id };
  }
  const { result } = await createFormLead(contact, phone, undefined, owner, formDateOf(opts));
  const guestId = result.enquiry.guest.id;
  await prisma.guest.update({
    where: { id: guestId },
    data: { customFields: { sharedContactOf: owner.id, sharedPhone: phone } },
  });
  await moveToDoctorConsultation(
    { id: result.enquiry.id, stage: result.enquiry.stage, deletedAt: null },
    guestId,
    result.enquiry.guest.fullName,
    { task: !opts.historical },
  ).catch((err) => logger.error({ err, enquiryId: result.enquiry.id }, "medical-form: stage move failed"));
  return { guestId, enquiryId: result.enquiry.id };
}

/**
 * Open a lead for a guest who is already on file, from a form that names them
 * and has no lead yet.
 *
 * For a guest with a phone this is createFormLead — createEnquiry finds them by
 * it. A household member opened for a shared phone has no phone (it is the
 * owner's), so their lead is written directly instead, routed the same way (the
 * pre-arrival rule, then the usual auto-assignment).
 */
export async function openLeadForKnownGuest(
  guest: { id: string; fullName: string; phone: string | null },
  contact: MedicalFormSubmission["contact"],
  opts: FormIntakeOptions = {},
): Promise<{ enquiryId: string }> {
  if (guest.phone) {
    const { result } = await createFormLead(contact, guest.phone, guest.fullName, undefined, formDateOf(opts));
    await moveToDoctorConsultation(
      { id: result.enquiry.id, stage: result.enquiry.stage, deletedAt: null },
      guest.id,
      guest.fullName,
      { task: !opts.historical },
    ).catch((err) => logger.error({ err, enquiryId: result.enquiry.id }, "medical-form: stage move failed"));
    return { enquiryId: result.enquiry.id };
  }

  const routing = await routeMedicalForm().catch(() => ({ assignee: null, reassignExisting: false }));
  const source = formLeadSource(contact);
  const rep = routing.assignee ?? (await resolveAutoAssignee(source, null, null, []).catch(() => null));
  const enquiry = await prisma.enquiry.create({
    data: {
      guestId: guest.id,
      source,
      stage: "new_lead",
      intakeNotes: formatMedicalFormNotes(contact) ?? undefined,
      lastActivityAt: new Date(),
      assignedToSub: rep?.sub ?? null,
      assignedToName: rep?.name ?? null,
    },
    select: { id: true, stage: true },
  });
  await prisma.activity.create({
    data: {
      enquiryId: enquiry.id,
      guestId: guest.id,
      actorSub: "inbound-mail",
      actorRole: "system",
      actorName: contact.complimentary ? "Complimentary consultation form" : "Medical screening form",
      actionType: "created",
      metadata: { source, returning: true, manual: false },
    },
  });
  await syncEnquiryTags(enquiry.id);
  await moveToDoctorConsultation({ id: enquiry.id, stage: enquiry.stage, deletedAt: null }, guest.id, guest.fullName, {
    task: !opts.historical,
  }).catch((err) => logger.error({ err, enquiryId: enquiry.id }, "medical-form: stage move failed"));
  return { enquiryId: enquiry.id };
}

/** What resolveMedicalFormGuest reads of a guest to decide whose form this is. */
const FORM_GUEST_SELECT = {
  id: true,
  fullName: true,
  phone: true,
  deletedAt: true,
  email: true,
  city: true,
  gender: true,
  dateOfBirth: true,
  formAge: true,
  formAgeOn: true,
  enquiries: {
    orderBy: { lastActivityAt: "desc" as const },
    take: 1,
    select: { id: true, stage: true, deletedAt: true },
  },
};

/**
 * Files one screening form: finds or creates the guest it is about, stores the
 * health record on THEM, and — unless told not to — makes sure they have a lead.
 *
 * Every form belongs to the PERSON IT NAMES. A phone number is not a person:
 * a form for somebody other than the card on that phone gets a card and a lead
 * of its own (see isAnotherPersonsForm), and that person's next form finds it
 * again (customFields.sharedContactOf).
 */
export async function resolveMedicalFormGuest(
  submission: MedicalFormSubmission,
  sourceMessageId: string | null,
  opts: FormIntakeOptions = {},
): Promise<FormIntakeResult> {
  const { contact, health } = submission;
  const phone = contact.phone!; // parseMedicalScreeningForm() requires this to be non-null
  const wantLead = opts.openLead !== false;
  const historical = opts.historical === true;

  // The record is about whoever the FORM names, which for a family sharing a
  // phone is not the guest this resolves to. Captured once and passed to
  // every write below so all three paths agree on the subject.
  const subject = {
    subjectName: contact.fullName,
    subjectPhone: phone,
    sourceMessageId,
    complimentary: contact.complimentary === true,
  };

  // Soft-deleted guests included — see resolveGuestId()'s note; the phone is
  // still unique against the hidden row, so a filtered miss becomes a P2002.
  const owner = await prisma.guest.findFirst({
    where: { phone },
    select: FORM_GUEST_SELECT,
  });

  if (owner) {
    // A form that opens no lead has no business bringing a deleted guest back.
    if (owner.deletedAt && wantLead) {
      await reviveGuestIfDeleted(owner.id, "medical screening form submitted");
    }

    // Whose form is this? Usually the guest the phone belongs to. But a family
    // shares a number, so it can be somebody else's — and then it needs a card
    // of its own, or two people end up on one. See shared-contact.ts for what
    // counts as "someone else".
    let existing = owner;
    if (!plainlySameName(owner.fullName, contact.fullName)) {
      const separate = await isSeparatePerson(owner, contact, sourceMessageId);
      const household = await prisma.guest.findMany({
        where: { deletedAt: null, customFields: { path: ["sharedContactOf"], equals: owner.id } },
        select: FORM_GUEST_SELECT,
      });
      const knownKin =
        household.find((g) => plainlySameName(g.fullName, contact.fullName)) ??
        (separate ? household.find((g) => samePerson(g.fullName, contact.fullName)) : undefined);
      if (knownKin) {
        // Their card was opened by an earlier form; this one belongs with it.
        existing = knownKin;
      } else if (separate) {
        try {
          const split = await openLeadForSharedContact({ id: owner.id, fullName: owner.fullName }, contact, phone, opts);
          await createHealthRecordFromForm({ guestId: split.guestId, record: health, ...subject }).catch((err) =>
            logger.error({ err, guestId: split.guestId }, "medical-form: health record write failed"),
          );
          logger.info(
            { ownerId: owner.id, guestId: split.guestId },
            "medical-form: form is for a different person on a shared phone — opened a separate card",
          );
          return { guestId: split.guestId, enquiryId: split.enquiryId, needsReview: false, ...(split.enquiryId ? { openedLead: true } : {}) };
        } catch (err) {
          // Better a form on the shared card, flagged, than no form at all —
          // fall through to the single-card path below.
          logger.error({ err, guestId: owner.id }, "medical-form: could not open a separate card; filing on the shared card");
        }
      }
    }
    const isOwner = existing.id === owner.id;

    // An address another card holds stays there: it is unique, and asking for
    // it would fail the whole update.
    const email = existing.email ?? (await emailFreeForNewGuest(contact.email));
    await prisma.guest.update({
      where: { id: existing.id },
      data: {
        email,
        city: existing.city ?? contact.city ?? undefined,
        gender: existing.gender ?? cardGender(contact.gender),
        dateOfBirth: existing.dateOfBirth ?? (contact.dateOfBirth ? new Date(contact.dateOfBirth) : undefined),
        ...formFill(existing, { ...contact, gender: null, dateOfBirth: null }, formDateOf(opts)),
      },
    }).catch((err) => logger.error({ err, guestId: existing.id }, "medical-form: guest backfill failed"));
    await createHealthRecordFromForm({ guestId: existing.id, record: health, ...subject }).catch((err) =>
      logger.error({ err, guestId: existing.id }, "medical-form: health record write failed"),
    );
    const openLead = existing.enquiries[0];
    if (openLead) {
      // A lead that already exists is only moved or handed over by a form that
      // has just arrived. History leaves it alone — see FormIntakeOptions.
      if ((opts.touchExistingLead ?? !historical) && wantLead) {
        await moveToDoctorConsultation(openLead, existing.id, existing.fullName).catch((err) =>
          logger.error({ err, enquiryId: openLead.id }, "medical-form: stage move failed"),
        );
        await handOverToFormTeam(openLead.id, existing.id).catch((err) =>
          logger.error({ err, enquiryId: openLead.id }, "medical-form: handover failed"),
        );
      }
      return { guestId: existing.id, enquiryId: openLead.id, needsReview: false };
    }

    // On file, but with no enquiry of any kind. Without a lead the form has
    // nothing to attach to and the guest never reaches the board — unless the
    // form is older than the cutoff, when the record alone is the point.
    if (!wantLead) return { guestId: existing.id, needsReview: false };
    try {
      // The owner (or a household member whose first lead went missing) gets one
      // through the same helper.
      const { enquiryId } = await openLeadForKnownGuest(
        { id: existing.id, fullName: existing.fullName, phone: isOwner ? phone : existing.phone },
        contact,
        opts,
      );
      logger.info({ guestId: existing.id }, "medical-form: opened a lead for a guest who had none");
      return { guestId: existing.id, enquiryId, needsReview: false, openedLead: true };
    } catch (err) {
      // The health record is already saved; what is missing is the card. Flag
      // the message for review so it is not a silent gap.
      logger.error({ err, guestId: existing.id }, "medical-form: could not open a lead for a guest with none");
      return { guestId: existing.id, needsReview: true };
    }
  }

  // Genuinely new phone number. Before the cutoff: the guest record and the
  // health record, no lead.
  if (!wantLead) {
    try {
      const guest = await prisma.guest.create({
        data: {
          fullName: contact.fullName,
          phone,
          email: await emailFreeForNewGuest(contact.email),
          city: contact.city ?? undefined,
          gender: cardGender(contact.gender),
          dateOfBirth: contact.dateOfBirth ? new Date(contact.dateOfBirth) : undefined,
          ...statedAgeData(contact, formDateOf(opts)),
        },
        select: { id: true },
      });
      await createHealthRecordFromForm({ guestId: guest.id, record: health, ...subject }).catch((err) =>
        logger.error({ err, guestId: guest.id }, "medical-form: health record write failed"),
      );
      return { guestId: guest.id, needsReview: false };
    } catch (err) {
      logger.error({ err, phone }, "medical-form: could not create a guest for a pre-cutoff form");
      throw err;
    }
  }

  // A real lead, with whatever basic info the
  // form provided; the two fields with no home on Guest or HealthRecord
  // (father/spouse name, how they heard about us) go into intakeNotes so
  // nothing from the submission is silently dropped.
  try {
    const { result, usableEmail } = await createFormLead(contact, phone, undefined, undefined, formDateOf(opts));
    await createHealthRecordFromForm({ guestId: result.enquiry.guest.id, record: health, ...subject }).catch((err) =>
      logger.error({ err, guestId: result.enquiry.guest.id }, "medical-form: health record write failed"),
    );
    // Straight to the doctor, exactly as a returning guest's lead is. The
    // form is the input the doctor waits on, and whether we happen to have
    // seen this phone number before says nothing about that — a first-time
    // submitter is if anything more urgent, not less.
    //
    // Created first and moved second rather than opened directly in the
    // stage: createEnquiry owns the new_lead default, and going through the
    // same helper keeps the side effects identical to every other route into
    // that column — the stage_change entry, the doctor-review task and the
    // tag re-sync.
    await moveToDoctorConsultation(
      { id: result.enquiry.id, stage: result.enquiry.stage, deletedAt: null },
      result.enquiry.guest.id,
      result.enquiry.guest.fullName,
      { task: !historical },
    ).catch((err) =>
      logger.error({ err, enquiryId: result.enquiry.id }, "medical-form: stage move failed"),
    );
    return {
      guestId: result.enquiry.guest.id,
      enquiryId: result.enquiry.id,
      needsReview: false,
      welcomeTo: result.returning.isReturning ? null : usableEmail ?? null,
      openedLead: true,
    };
  } catch (err) {
    logger.error({ err, phone }, "medical-form auto-enquiry failed; falling back to guest-only capture");
    const guest = await prisma.guest.upsert({
      where: { phone },
      update: {},
      create: {
        fullName: contact.fullName,
        phone,
        email: await emailFreeForNewGuest(contact.email),
        city: contact.city ?? undefined,
        gender: cardGender(contact.gender),
        dateOfBirth: contact.dateOfBirth ? new Date(contact.dateOfBirth) : undefined,
        ...statedAgeData(contact, formDateOf(opts)),
      },
      select: { id: true },
    });
    await createHealthRecordFromForm({ guestId: guest.id, record: health, ...subject }).catch(() => {});
    return { guestId: guest.id, needsReview: true };
  }
}

/** isAnotherPersonsForm, against the card's own earlier forms. */
async function isSeparatePerson(
  owner: { id: string; fullName: string; gender: string | null; dateOfBirth: Date | null },
  contact: MedicalFormSubmission["contact"],
  sourceMessageId: string | null,
): Promise<boolean> {
  const earlier = await prisma.healthProfile.findMany({
    where: { guestId: owner.id, ...(sourceMessageId ? { NOT: { sourceMessageId } } : {}) },
    select: { subjectName: true },
  });
  return isAnotherPersonsForm(owner, contact, earlier.map((e) => e.subjectName));
}

/**
 * An email from a guest we already have. It goes onto the lead they have open;
 * if they have none, it opens one — so a guest writing in always reaches the
 * board, the same as a stranger does.
 *
 * "Open" matches createEnquiry's own rule: anything but Lost / Not a lead, and
 * not deleted. That includes Converted, so a guest mid-stay writing in joins
 * their stay card. Three cases keep the old attach-to-latest behaviour instead:
 *   - the newest lead is Not a lead (spam, vendors, internal): opening a fresh
 *     one on every message would undo staff marking the sender as not a lead;
 *   - every lead is deleted: processMessage revives it, as before;
 *   - opening a lead failed: the message is kept and flagged for review.
 */
export async function resolveKnownSender(
  guest: {
    id: string;
    fullName: string;
    phone: string | null;
    enquiries: Array<{ id: string; stage: string; deletedAt: Date | null }>;
  },
  fromEmail: string,
  subject: string | null | undefined,
): Promise<{ guestId: string; enquiryId?: string; needsReview: boolean; welcomeTo?: string | null }> {
  const open = guest.enquiries.find((e) => !e.deletedAt && e.stage !== "lost" && e.stage !== "non_leads");
  if (open) return { guestId: guest.id, enquiryId: open.id, needsReview: false };

  const latest = guest.enquiries[0];
  const keepOnLatest = latest && (latest.stage === "non_leads" || latest.deletedAt);
  if (keepOnLatest) return { guestId: guest.id, enquiryId: latest.id, needsReview: false };

  try {
    const result = await createEnquiry({
      fullName: guest.fullName,
      email: fromEmail,
      phone: guest.phone ?? undefined,
      source: "email",
      note: subject ? `Inbound email: ${subject}` : "Inbound email",
    });
    return { guestId: result.enquiry.guest.id, enquiryId: result.enquiry.id, needsReview: false };
  } catch (err) {
    logger.error({ err, guestId: guest.id }, "inbound email: could not open a lead for a known guest");
    return { guestId: guest.id, enquiryId: latest?.id, needsReview: true };
  }
}

// Exported for the threading tests; the poller is its only caller.
export async function resolveGuestId(
  mailbox: MailboxConfig,
  parsed: ParsedMail,
  fromEmail: string | null,
  text: string,
): Promise<{ guestId: string; enquiryId?: string; needsReview: boolean; welcomeTo?: string | null }> {
  // 1) A medical-screening form (the "Pre-Booking Guest Medical Screening Form"
  // notification, matched by its stable subject line, or the Complimentary
  // Doctor Consultation Request, matched by a body phrase) is handled as a form
  // BEFORE the thread match below, when it is a fresh notification.
  //
  // It used to come after. A notification that carried threading headers — or
  // one the owner forwarded again ("Fwd: …") — was filed on whichever guest the
  // earlier message in that thread belonged to, and never read as a form at all:
  // no health record, no lead for the person it names. A reply ("Re: …") still
  // threads, since a guest quoting the form back is a conversation, not a second
  // submission.
  //
  // Both forms go to the MEDICAL path on purpose: they carry health issues,
  // medications, allergies and substance reliance, which belong in the encrypted
  // health profile. Left to the generic website-form parser below, the
  // consultation form produced a guest whose name held their date of birth and
  // whose city column held their medical history in clear text.
  const formSubmission = parseFormEmail(parsed.subject, text);
  const freshForm = formSubmission !== null && !isReplySubject(parsed.subject);

  // 2) Thread match: In-Reply-To / References → one of our stored messages.
  // Takes priority over everything below — a reply that happens to quote
  // form-style text shouldn't spawn a second lead instead of threading onto the
  // original.
  const refIds = [
    ...(parsed.inReplyTo ? [parsed.inReplyTo] : []),
    ...normalizeRefs(parsed.references),
  ];
  if (refIds.length && !freshForm) {
    const prior = await prisma.message.findFirst({
      where: { mailboxId: mailbox.id, messageId: { in: refIds }, guestId: { not: null } },
      select: { guestId: true, enquiryId: true },
    });
    if (prior?.guestId) {
      return {
        guestId: prior.guestId,
        enquiryId: prior.enquiryId ?? undefined,
        needsReview: false,
      };
    }
  }

  // A form that did not parse (unexpected format, no name or phone) falls
  // through to normal handling rather than silently dropping the email.
  if (formSubmission) return resolveMedicalFormGuest(formSubmission, parsed.messageId ?? null, { formDate: parsed.date });

  // 3a) A programme landing-page form ("New Sleep Restoration Inquiry -
  // trewellness.in"). Identified by its subject, so it may be phone-only —
  // which the general parser below must never accept. Without this, these
  // all fell through to step 4 and landed on the site's own sender, the
  // "trē wellness" guest.
  const landingLead = parseLandingPageForm(parsed.subject, text);
  if (landingLead) {
    return resolveWebsiteFormLead(landingLead, parsed.subject);
  }

  // 3) A recognized website-form submission — checked before the generic
  // sender-based lookup below since fromEmail is this mailbox's own address,
  // not the customer's (see resolveWebsiteFormLead's comment).
  const formLead = parseWebsiteFormEmail(text);
  if (formLead) {
    return resolveWebsiteFormLead(formLead, parsed.subject);
  }

  // 4) Sender → existing guest by email.
  if (fromEmail) {
    // Soft-deleted guests included: they still own this address on the unique
    // index, so skipping them means a create that P2002s. Revive instead —
    // blocked senders were already dropped by processMessage().
    const guest = await prisma.guest.findFirst({
      where: { email: fromEmail },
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
    });
    if (guest) {
      if (guest.deletedAt) await reviveGuestIfDeleted(guest.id, "inbound email");
      return resolveKnownSender(guest, fromEmail, parsed.subject);
    }
  }

  // 5) Unknown sender.
  const fromName = parsed.from?.value?.[0]?.name?.trim();
  const displayName = fromName || fromEmail || "Unknown sender";

  // Unknown sender: always create a new enquiry/ticket (source=email), even for
  // non-sales mailboxes, so inbound strangers consistently land in the pipeline.
  // If lead creation fails, we still store the message on a review guest.
  try {
    const result = await createEnquiry({
      fullName: displayName,
      email: fromEmail ?? undefined,
      source: "email",
      note: parsed.subject ? `Inbound email: ${parsed.subject}` : "Inbound email",
    });
    return {
      guestId: result.enquiry.guest.id,
      enquiryId: result.enquiry.id,
      needsReview: false,
      welcomeTo: result.returning.isReturning ? null : fromEmail,
    };
  } catch (err) {
    logger.error({ err, mailbox: mailbox.id, fromEmail }, "inbound auto-enquiry failed; falling back to guest-only capture");
    // Matches on email alone, so it can land on a soft-deleted guest and file
    // the mail against a record nobody can see — revive, same as the WhatsApp
    // fallback.
    const guest = fromEmail
      ? await prisma.guest.upsert({
          where: { email: fromEmail },
          update: {},
          create: { fullName: displayName, email: fromEmail },
          select: { id: true },
        })
      : await prisma.guest.create({
          data: { fullName: displayName },
          select: { id: true },
        });
    if (fromEmail) {
      await reviveGuestIfDeleted(guest.id, "inbound email (enquiry creation failed)");
    }
    return { guestId: guest.id, needsReview: true };
  }
}

async function processMessage(mailbox: MailboxConfig, source: Buffer): Promise<void> {
  const parsed = await simpleParser(source);
  const messageId = parsed.messageId ?? null;

  // Dedup — idempotent across re-polls.
  if (messageId) {
    const exists = await prisma.message.findUnique({ where: { messageId } });
    if (exists) return;
  }

  const fromEmail = parsed.from?.value?.[0]?.address?.toLowerCase() ?? null;

  // A blocked guest's incoming email is dropped here, before anything is
  // stored — checked directly against fromEmail rather than through
  // resolveGuestId, since blocking only ever applies to a guest that
  // already exists. Same reasoning/placement as the WhatsApp webhook's
  // equivalent check.
  if (fromEmail) {
    // No deletedAt filter — a guest blocked and then soft-deleted stays
    // blocked, and never reaches the revive in resolveGuestId(). Same
    // reasoning as the WhatsApp webhook's equivalent check.
    const blockedGuest = await prisma.guest.findFirst({
      where: { email: fromEmail, isBlocked: true },
      select: { id: true },
    });
    if (blockedGuest) {
      logger.info({ mailbox: mailbox.id, fromEmail }, "inbound email: sender is a blocked guest, ignoring");
      return;
    }
  }

  const text = parsed.text?.trim() || htmlToText(parsed.html || undefined);
  const { guestId, enquiryId, needsReview, welcomeTo } = await resolveGuestId(mailbox, parsed, fromEmail, text);

  // The matched enquiry may be soft-deleted (resolveGuestId doesn't filter
  // it out) — revive it rather than silently attaching this message to a
  // hidden ticket.
  if (enquiryId) await reviveEnquiryIfDeleted(enquiryId).catch(() => {});

  await prisma.message.create({
    data: {
      guestId,
      enquiryId: enquiryId ?? null,
      mailboxId: mailbox.id,
      channel: "email",
      direction: "inbound",
      subject: parsed.subject ?? null,
      body: text || "(no text content)",
      bodyHtml: typeof parsed.html === "string" ? parsed.html : null,
      fromEmail,
      toEmail: mailbox.address,
      messageId,
      inReplyTo: parsed.inReplyTo ?? null,
      references: [
        ...(parsed.inReplyTo ? [parsed.inReplyTo] : []),
        ...normalizeRefs(parsed.references),
      ],
      // Names only — the files themselves are not stored. Enough for the
      // conversation to show that something was attached, and what.
      attachmentNames: realAttachmentNames(parsed.attachments),
      status: "received",
      needsReview,
    },
  });

  await prisma.activity.create({
    data: {
      guestId,
      enquiryId: enquiryId ?? null,
      actorSub: "inbound",
      actorRole: "system",
      actorName: fromEmail ?? "Inbound",
      actionType: "message_received",
      metadata: { channel: "email", mailbox: mailbox.id, subject: parsed.subject ?? "" },
    },
  });

  // Flag the enquiry so the card lights up on the Kanban board.
  // Only for existing enquiries (new leads are already visible as new_lead cards).
  if (enquiryId && !needsReview) {
    await prisma.enquiry.update({
      where: { id: enquiryId },
      data: { needsAttention: true, lastActivityAt: new Date() },
    }).catch(() => null);
  }

  // A guest answering a tagged bulk email earns that tag on their lead.
  // Email threading (In-Reply-To/References) makes this an exact match in
  // the common case. Never throws.
  await applyReplyTag({
    guestId,
    enquiryId,
    channel: "email",
    inReplyTo: parsed.inReplyTo ?? null,
    references: normalizeRefs(parsed.references),
  });

  // Keyword auto-tags from the subject and body. Before the auto-reply so the
  // tags are on the lead even if sending later fails. Never throws.
  await applyEmailAutoTags({
    mailboxId: mailbox.id,
    guestId,
    enquiryId,
    subject: parsed.subject ?? "",
    body: text,
  });

  // Onboarding welcome — only when this very email brought a brand-new
  // guest into the CRM (welcomeTo is null/undefined in every other case).
  // After the inbound Message row, so their thread reads in real order.
  let welcomeSent = false;
  if (welcomeTo) {
    welcomeSent = await maybeSendWelcomeEmail({ guestId, enquiryId, to: welcomeTo });
  }

  // Trigger-word auto-reply. LAST, and only after the inbound row exists —
  // the reply's own row is written against it, and the cooldown that stops a
  // loop is a query over exactly those rows. Never throws.
  //
  // The reply is held back only when a welcome email ACTUALLY went out, so a guest never gets
  // two machine-written messages in the same second. It used to be skipped
  // for every brand-new guest — and with the welcome email switched off, that
  // silently swallowed the auto-reply for exactly the people most likely to
  // trigger one: first-time enquirers asking for a sample itinerary.
  // Always called, so a matching rule can still tag the lead; it is only the
  // reply that is held back when a welcome email has just gone out.
  await maybeSendEmailAutoReply({
    mailboxId: mailbox.id,
    parsed,
    fromEmail,
    body: text,
    guestId,
    enquiryId,
    inReplyToMessageId: messageId,
    welcomeSent,
  });

  logger.info({ mailbox: mailbox.id, fromEmail, needsReview }, "inbound email stored");
}

async function pollMailbox(mailbox: MailboxConfig): Promise<void> {
  const client = new ImapFlow({
    host: mailbox.imap.host,
    port: mailbox.imap.port,
    secure: true,
    auth: { user: mailbox.imap.user, pass: mailbox.imap.pass },
    logger: false,
  });

  await client.connect();
  try {
    const lock = await client.getMailboxLock("INBOX");
    try {
      const state = await prisma.mailboxState.upsert({
        where: { mailboxId: mailbox.id },
        update: {},
        create: { mailboxId: mailbox.id, folder: "INBOX", lastUid: 0 },
      });

      const box = client.mailbox;
      const uidNext = (box && typeof box !== "boolean" && box.uidNext) || 1;
      const uidValidity = box && typeof box !== "boolean" ? (box.uidValidity ?? null) : null;

      // UIDs are only comparable within one (server, UIDVALIDITY) pair. If
      // the mailboxId's env creds got repointed at a different account (or
      // this is the first run), the stored lastUid is either 0 or meaningless
      // in this account's UID space — re-anchor to the current tip instead of
      // treating everything since lastUid as unread, or a creds swap imports
      // the whole new inbox as leads.
      // A cursor PAST the mailbox tip can never match anything: the fetch
      // range is `lastUid + 1:*`, so polling returns nothing for ever with no
      // error and no log, and inbound email just stops.
      //
      // REFUSE TO POLL rather than re-anchor. The overwhelmingly likely cause
      // is that these credentials point at the wrong account — a restored or
      // synced database brings MailboxState with it while the env stays put —
      // and the cursor is perfectly valid for the mailbox it came from.
      // Re-anchoring to this (wrong) mailbox's tip would throw that cursor
      // away for good; pointing the credentials back afterwards would then
      // re-ingest the entire account as new leads. Both happened here: a
      // cursor of 4917 was correct for a mailbox with uidNext 5030, and got
      // overwritten with 117 by the account the env had drifted onto.
      //
      // Stopping is safe and reversible: fix the credentials and the next
      // poll resumes exactly where it left off.
      if (state.lastUid >= uidNext) {
        logger.error(
          { mailbox: mailbox.id, lastUid: state.lastUid, uidNext },
          "inbound poll: stored cursor is beyond this mailbox's newest UID — " +
            "refusing to poll. These credentials almost certainly point at a " +
            "different account than the cursor came from; check the mailbox's " +
            "IMAP user. The cursor is left untouched.",
        );
        return;
      }

      const isNewAccount =
        state.lastUid === 0 || (uidValidity != null && state.uidValidity !== uidValidity);
      if (isNewAccount) {
        await prisma.mailboxState.update({
          where: { mailboxId: mailbox.id },
          data: { lastUid: Math.max(0, uidNext - 1), uidValidity },
        });
        // uidValidity is a bigint — pino's JSON serializer can't handle that,
        // so log it as a Number (IMAP UIDVALIDITY is 32-bit, well within safe range).
        logger.info(
          { mailbox: mailbox.id, anchorUid: uidNext - 1, uidValidity: uidValidity != null ? Number(uidValidity) : null },
          "inbound poll anchored",
        );
        return;
      }

      let maxUid = state.lastUid;
      const range = `${state.lastUid + 1}:*`;
      for await (const msg of client.fetch(range, { uid: true, source: true }, { uid: true })) {
        if (msg.uid <= state.lastUid) continue;
        if (msg.source) {
          try {
            await processMessage(mailbox, msg.source as Buffer);
          } catch (err) {
            logger.error({ err, uid: msg.uid, mailbox: mailbox.id }, "inbound process failed");
          }
        }
        if (msg.uid > maxUid) maxUid = msg.uid;
      }

      if (maxUid > state.lastUid) {
        await prisma.mailboxState.update({
          where: { mailboxId: mailbox.id },
          data: { lastUid: maxUid },
        });
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
}

let polling = false;

/** Poll every configured mailbox once (guards against overlapping runs). */
export async function pollInbound(): Promise<void> {
  if (polling) return;
  polling = true;
  try {
    // One poller per INBOX, not per mailbox — see pollableMailboxes(). Two
    // mailboxes on one account raced for the same messages and the winner
    // stamped its own mailboxId, which decided at random which thread a
    // guest's email appeared in.
    const skipped = duplicatePollMailboxes();
    if (skipped.length) {
      logger.info(
        { skipped: skipped.map((m) => m.id) },
        "mailbox poll: skipping mailboxes that share an inbox with one already polled",
      );
    }
    for (const mailbox of pollableMailboxes()) {
      try {
        await pollMailbox(mailbox);
      } catch (err) {
        logger.error({ err, mailbox: mailbox.id }, "mailbox poll failed");
      }
    }
  } finally {
    polling = false;
  }
}
