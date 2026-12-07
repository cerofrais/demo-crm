import { prisma } from "./prisma";
import { effectiveFormDate, formBecomesLead, FORM_LEAD_CUTOFF } from "./form-cutoff";
import type { FormEmail } from "./form-mailbox";
import { isAnotherPersonsForm, samePerson } from "./shared-contact";

/**
 * Compares the screening-form emails in the mailbox with what the CRM holds —
 * health records and leads — and says, per form, what is missing.
 *
 * READ-ONLY: this module only ever SELECTs. The decisions are in classifyForm,
 * which is pure so the rules can be tested without a database.
 */

export type Issue =
  /** The email is in the mailbox but neither a Message nor a health record exists for it. */
  | "not-ingested"
  /** A Message row exists but no health record was written from it. */
  | "stored-without-record"
  /** The record sits on another person's card (two people share this phone). */
  | "record-on-wrong-card"
  /** The form names someone who shares the phone with the card owner and has no card of their own. */
  | "shares-phone-no-own-card"
  /** On or after the cutoff and the person has a card but no lead. */
  | "no-lead"
  /** Before the cutoff and the person has a lead anyway — information only. */
  | "lead-before-cutoff";

export interface FormFacts {
  name: string;
  phone: string;
  gender: string | null;
  dateOfBirth: string | null;
  wantsLead: boolean;
  stored: boolean;
  record: { guestId: string } | null;
  /** The guest holding this phone number. */
  owner: { id: string; fullName: string; gender: string | null; dateOfBirth: Date | null } | null;
  /** The guest who IS the form's subject — the owner if the names agree, else a household member. */
  subject: { id: string; hasLead: boolean } | null;
  /** Names on the owner's OTHER stored forms (this form's own record left out). */
  ownerOtherFormNames: string[];
}

export function classifyForm(f: FormFacts): Issue[] {
  const issues: Issue[] = [];
  if (!f.stored && !f.record) issues.push("not-ingested");
  else if (!f.record) issues.push("stored-without-record");

  if (f.owner && !f.subject) {
    const separate = isAnotherPersonsForm(
      f.owner,
      { fullName: f.name, gender: f.gender, dateOfBirth: f.dateOfBirth },
      f.ownerOtherFormNames,
    );
    if (separate) issues.push("shares-phone-no-own-card");
  }
  if (f.record && f.subject && f.record.guestId !== f.subject.id) issues.push("record-on-wrong-card");

  if (f.wantsLead && f.subject && !f.subject.hasLead) issues.push("no-lead");
  if (!f.wantsLead && f.subject?.hasLead) issues.push("lead-before-cutoff");
  return issues;
}

export interface AuditRow {
  messageId: string | null;
  mailbox: string;
  folder: string;
  subject: string | null;
  name: string;
  phone: string;
  formDate: string | null;
  arrivedAt: string | null;
  effectiveDate: string | null;
  wantsLead: boolean;
  issues: Issue[];
  /** Mentions a thread (In-Reply-To / References) — the old thread-match path would have swallowed it. */
  hasThreadHeaders: boolean;
}

export async function auditForms(emails: FormEmail[], cutoff: Date = FORM_LEAD_CUTOFF): Promise<AuditRow[]> {
  const forms = emails.filter((e) => e.submission);
  const ids = forms.map((e) => e.messageId).filter((x): x is string => !!x);
  const phones = Array.from(new Set(forms.map((e) => e.submission!.contact.phone!)));

  const [messages, records, owners] = await Promise.all([
    prisma.message.findMany({ where: { messageId: { in: ids } }, select: { messageId: true } }),
    prisma.healthProfile.findMany({ where: { sourceMessageId: { in: ids } }, select: { sourceMessageId: true, guestId: true } }),
    prisma.guest.findMany({
      where: { phone: { in: phones } },
      select: {
        id: true,
        fullName: true,
        phone: true,
        gender: true,
        dateOfBirth: true,
        enquiries: { where: { deletedAt: null }, select: { id: true }, take: 1 },
        healthProfiles: { select: { subjectName: true, sourceMessageId: true } },
      },
    }),
  ]);
  const storedIds = new Set(messages.map((m) => m.messageId));
  const recordByMsg = new Map(records.map((r) => [r.sourceMessageId, r.guestId]));
  const ownerByPhone = new Map(owners.map((g) => [g.phone, g]));

  // Household members: a guest opened for a different person on a shared phone
  // carries customFields.sharedContactOf = the owner's id.
  const household = owners.length
    ? await prisma.guest.findMany({
        where: { OR: owners.map((o) => ({ customFields: { path: ["sharedContactOf"], equals: o.id } })) },
        select: {
          id: true,
          fullName: true,
          customFields: true,
          enquiries: { where: { deletedAt: null }, select: { id: true }, take: 1 },
        },
      })
    : [];

  return forms.map((e): AuditRow => {
    const { contact } = e.submission!;
    const owner = ownerByPhone.get(contact.phone!) ?? null;
    let subject: FormFacts["subject"] = null;
    if (owner) {
      if (samePerson(owner.fullName, contact.fullName)) {
        subject = { id: owner.id, hasLead: owner.enquiries.length > 0 };
      } else {
        const kin = household.find(
          (g) =>
            (g.customFields as { sharedContactOf?: string } | null)?.sharedContactOf === owner.id &&
            samePerson(g.fullName, contact.fullName),
        );
        if (kin) subject = { id: kin.id, hasLead: kin.enquiries.length > 0 };
      }
    }
    const facts: FormFacts = {
      name: contact.fullName,
      phone: contact.phone!,
      gender: contact.gender,
      dateOfBirth: contact.dateOfBirth,
      wantsLead: formBecomesLead(e.headerDate, e.arrivedAt, cutoff),
      stored: e.messageId ? storedIds.has(e.messageId) : false,
      record: e.messageId && recordByMsg.has(e.messageId) ? { guestId: recordByMsg.get(e.messageId)! } : null,
      owner: owner && { id: owner.id, fullName: owner.fullName, gender: owner.gender, dateOfBirth: owner.dateOfBirth },
      subject,
      ownerOtherFormNames: owner
        ? owner.healthProfiles.filter((h) => h.sourceMessageId !== e.messageId).map((h) => h.subjectName ?? "")
        : [],
    };
    return {
      messageId: e.messageId,
      mailbox: e.mailboxId,
      folder: e.folder,
      subject: e.subject,
      name: contact.fullName,
      phone: contact.phone!,
      formDate: e.headerDate?.toISOString() ?? null,
      arrivedAt: e.arrivedAt?.toISOString() ?? null,
      effectiveDate: effectiveFormDate(e.headerDate, e.arrivedAt)?.toISOString() ?? null,
      wantsLead: facts.wantsLead,
      issues: classifyForm(facts),
      hasThreadHeaders: Boolean(e.inReplyTo) || e.references.length > 0,
    };
  });
}

export interface UnusableForm {
  messageId: string | null;
  formDate: string | null;
  arrivedAt: string | null;
  /** What could still be read off it, so the guest can be reached some other way. */
  name: string | null;
  email: string | null;
}

/**
 * A fresh screening-form notification that still names nobody we can file —
 * typically a form submitted with no phone number (the field was left at "+91"),
 * which is the one identity the intake keys on. They never reached the CRM and
 * never can without a person acting, so they are listed rather than counted
 * as ingested or missing.
 */
export function unusableForms(emails: FormEmail[]): UnusableForm[] {
  return emails
    .filter(
      (e) =>
        !e.submission &&
        e.subject?.includes("Pre-Booking Guest Medical Screening Form") &&
        !/^\s*(re|fwd?)\s*:/i.test(e.subject),
    )
    .map((e) => ({
      messageId: e.messageId,
      formDate: e.headerDate?.toISOString() ?? null,
      arrivedAt: e.arrivedAt?.toISOString() ?? null,
      name: /(?:First\s+)?Name\s+(.+?)\s+(?:Last Name|Age|Date of Birth|DOB)\b/i.exec(e.text.replace(/\s+/g, " "))?.[1]?.trim() ?? null,
      email: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.exec(e.text)?.[0]?.toLowerCase() ?? null,
    }));
}

const ISSUE_TITLE: Record<Issue, string> = {
  "not-ingested": "In the mailbox but never ingested (no message, no health record)",
  "stored-without-record": "Stored as a message but no health record was written",
  "record-on-wrong-card": "Health record sits on a different person's card",
  "shares-phone-no-own-card": "Different person on a shared phone, with no card of their own",
  "no-lead": "Has a card but no lead (form on/after the cutoff)",
  "lead-before-cutoff": "Has a lead although the form is before the cutoff (information only)",
};

export function summarise(rows: AuditRow[]): Record<Issue | "forms" | "clean" | "afterCutoff" | "beforeCutoff", number> {
  const count = (i: Issue) => rows.filter((r) => r.issues.includes(i)).length;
  return {
    forms: rows.length,
    afterCutoff: rows.filter((r) => r.wantsLead).length,
    beforeCutoff: rows.filter((r) => !r.wantsLead).length,
    clean: rows.filter((r) => !r.issues.some((i) => i !== "lead-before-cutoff")).length,
    "not-ingested": count("not-ingested"),
    "stored-without-record": count("stored-without-record"),
    "record-on-wrong-card": count("record-on-wrong-card"),
    "shares-phone-no-own-card": count("shares-phone-no-own-card"),
    "no-lead": count("no-lead"),
    "lead-before-cutoff": count("lead-before-cutoff"),
  };
}

export function renderMarkdown(rows: AuditRow[], cutoff: Date = FORM_LEAD_CUTOFF, unusable: UnusableForm[] = []): string {
  const s = summarise(rows);
  const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "?");
  const lines: string[] = [
    "# Screening-form audit (read-only)",
    "",
    `Cutoff for leads: ${cutoff.toISOString()} (1 Aug 2026 IST) — judged on the older of the form's date and its arrival date.`,
    "",
    `- Form emails read from the mailbox: **${s.forms}** (${s.afterCutoff} on/after the cutoff, ${s.beforeCutoff} before)`,
    `- Fully in order: **${s.clean}**`,
    ...(Object.keys(ISSUE_TITLE) as Issue[]).map((i) => `- ${ISSUE_TITLE[i]}: **${s[i]}**`),
    "",
  ];
  for (const issue of Object.keys(ISSUE_TITLE) as Issue[]) {
    const hit = rows.filter((r) => r.issues.includes(issue));
    if (!hit.length) continue;
    lines.push(`## ${ISSUE_TITLE[issue]} (${hit.length})`, "", "| Name | Phone | Form date | Arrived | Message-ID |", "|---|---|---|---|---|");
    for (const r of hit.sort((a, b) => (a.effectiveDate ?? "").localeCompare(b.effectiveDate ?? ""))) {
      lines.push(`| ${r.name} | ${r.phone} | ${day(r.formDate)} | ${day(r.arrivedAt)} | ${r.messageId ?? "—"} |`);
    }
    lines.push("");
  }
  if (unusable.length) {
    lines.push(
      `## Form emails with no usable phone number (${unusable.length})`,
      "",
      "These can never be filed automatically — the form was sent without a phone. Reach the guest by the email below, or ignore.",
      "",
      "| Name | Email | Form date | Message-ID |",
      "|---|---|---|---|",
    );
    for (const u of unusable.sort((a, b) => (a.formDate ?? "").localeCompare(b.formDate ?? ""))) {
      lines.push(`| ${u.name ?? "?"} | ${u.email ?? "?"} | ${day(u.formDate)} | ${u.messageId ?? "—"} |`);
    }
    lines.push("");
  }
  return lines.join("\n");
}
