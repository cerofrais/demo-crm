import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { pollableMailboxes, type MailboxConfig } from "./mailboxes";
import {
  DOCTOR_CONSULTATION_BODY_MARKER,
  MEDICAL_FORM_SUBJECT_SUBSTRING,
  parseFormEmail,
  type MedicalFormSubmission,
} from "./medical-form-parser";

/**
 * Reads the screening-form emails straight out of the mailbox, READ-ONLY, for
 * the audit and the historical import (scripts/audit-form-emails.ts,
 * scripts/import-form-emails.ts).
 *
 * Nothing here changes the mailbox: the folder is opened read-only, messages
 * are fetched with BODY.PEEK (imapflow's `source`), no flag is set and nothing
 * is moved or deleted. The live poller's UID cursor is not touched either, so
 * running this has no effect on what the poller will read next.
 */

export interface FormEmail {
  mailboxId: string;
  folder: string;
  uid: number;
  messageId: string | null;
  subject: string | null;
  fromEmail: string | null;
  /** The Date: header — when the sender (or the site's mailer) says it was sent. */
  headerDate: Date | null;
  /** When the mailbox received it (IMAP INTERNALDATE). */
  arrivedAt: Date | null;
  inReplyTo: string | null;
  references: string[];
  text: string;
  /** Null when the email names no form, or lacks a name or phone. */
  submission: MedicalFormSubmission | null;
}

function htmlToPlain(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface ReadFormEmailsOptions {
  /** Which mailbox ids to read. Default: every pollable one (one per inbox). */
  mailboxes?: MailboxConfig[];
  /** Folder names. Default: INBOX plus the account's All Mail, if it has one. */
  folders?: string[];
  since?: Date;
  onProgress?: (message: string) => void;
}

export async function readFormEmails(opts: ReadFormEmailsOptions = {}): Promise<FormEmail[]> {
  const mailboxes = opts.mailboxes ?? pollableMailboxes();
  const log = opts.onProgress ?? (() => {});
  const out: FormEmail[] = [];
  const seen = new Set<string>();

  for (const mailbox of mailboxes) {
    const client = new ImapFlow({
      host: mailbox.imap.host,
      port: mailbox.imap.port,
      secure: true,
      auth: { user: mailbox.imap.user, pass: mailbox.imap.pass },
      logger: false,
    });
    await client.connect();
    try {
      let folders = opts.folders;
      if (!folders) {
        folders = ["INBOX"];
        const all = (await client.list()).find((f) => f.specialUse === "\\All");
        if (all) folders.push(all.path);
      }
      for (const folder of folders) {
        // readOnly: EXAMINE rather than SELECT, so the server cannot change a flag even by accident.
        const lock = await client.getMailboxLock(folder, { readOnly: true });
        try {
          const since = opts.since ? { since: opts.since } : {};
          const bySubject = (await client.search({ subject: MEDICAL_FORM_SUBJECT_SUBSTRING, ...since }, { uid: true })) || [];
          const byBody = (await client.search({ body: DOCTOR_CONSULTATION_BODY_MARKER, ...since }, { uid: true })) || [];
          const uids = Array.from(new Set([...bySubject, ...byBody])).sort((a, b) => a - b);
          log(`${mailbox.id} ${folder}: ${uids.length} candidate emails`);
          if (!uids.length) continue;
          for await (const msg of client.fetch(uids, { uid: true, source: true, internalDate: true }, { uid: true })) {
            if (!msg.source) continue;
            const parsed = await simpleParser(msg.source as Buffer);
            const key = parsed.messageId ?? `${mailbox.id}:${folder}:${msg.uid}`;
            if (seen.has(key)) continue;
            seen.add(key);
            const text = parsed.text?.trim() || htmlToPlain(typeof parsed.html === "string" ? parsed.html : "");
            const refs = parsed.references ? (Array.isArray(parsed.references) ? parsed.references : [parsed.references]) : [];
            out.push({
              mailboxId: mailbox.id,
              folder,
              uid: msg.uid,
              messageId: parsed.messageId ?? null,
              subject: parsed.subject ?? null,
              fromEmail: parsed.from?.value?.[0]?.address?.toLowerCase() ?? null,
              headerDate: parsed.date ?? null,
              arrivedAt: msg.internalDate instanceof Date ? msg.internalDate : msg.internalDate ? new Date(msg.internalDate) : null,
              inReplyTo: parsed.inReplyTo ?? null,
              references: refs,
              text,
              submission: parseFormEmail(parsed.subject, text),
            });
          }
        } finally {
          lock.release();
        }
      }
    } finally {
      await client.logout().catch(() => {});
    }
  }
  return out;
}
