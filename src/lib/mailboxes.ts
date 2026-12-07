import { can, type AppRole } from "./rbac";

/**
 * Role-based mailbox registry (env-driven).
 *
 * Trē uses a small set of shared mailboxes, not one per user:
 *   • "sales"  — all sales roles (Admin/Manager/Reception/Staff) send & receive here
 *                (hello@trewellness.in — one Google account, send and receive)
 *   • "doctor" — the doctor's own mailbox; separate conversations
 *
 * Each mailbox is configured via env with a PREFIX (SALES_ / DOCTOR_). A mailbox
 * with no SMTP credentials is treated as "not configured" (compose disabled, the
 * inbound poller skips it) so the doctor mailbox can be added later without code
 * changes.
 */
export type MailboxId = "sales" | "doctor";

export interface MailboxConfig {
  id: MailboxId;
  label: string;
  /** From/Reply-To header, e.g. "Trē Wellness <hello@trewellness.in>" */
  from: string;
  /** bare address parsed from `from` */
  address: string;
  /** Unknown inbound here auto-creates a lead (sales only). */
  createsLeads: boolean;
  smtp: { host: string; port: number; secure: boolean; user: string; pass: string };
  imap: { host: string; port: number; user: string; pass: string };
  /** true when SMTP creds are present */
  configured: boolean;
}

function parseAddress(from: string): string {
  const m = from.match(/<([^>]+)>/);
  return (m ? m[1] : from).trim();
}

/**
 * Parse an env boolean tolerantly. Previously `secure` was `=== "true"`, so
 * `SMTP_SECURE=1` (or TRUE/yes/on) silently resolved to false — nodemailer then
 * opened a plaintext socket to an implicit-TLS port (:465) and hung, failing
 * every outbound email. Accept the common truthy spellings.
 */
function envBool(v: string | undefined, fallback = false): boolean {
  if (v === undefined || v === "") return fallback;
  return ["1", "true", "yes", "on"].includes(v.trim().toLowerCase());
}

function buildMailbox(
  id: MailboxId,
  prefix: string,
  label: string,
  createsLeads: boolean,
): MailboxConfig {
  const e = process.env;
  const user = e[`${prefix}_SMTP_USER`] ?? "";
  const pass = e[`${prefix}_SMTP_PASS`] ?? "";
  const address = e[`${prefix}_SMTP_USER`] ?? "";
  const from = e[`${prefix}_FROM`] ?? (address ? `Trē Wellness <${address}>` : "");
  return {
    id,
    label,
    from,
    address: parseAddress(from || address),
    createsLeads,
    smtp: {
      host: e[`${prefix}_SMTP_HOST`] ?? "smtp.gmail.com",
      port: Number(e[`${prefix}_SMTP_PORT`] ?? 587),
      secure: envBool(e[`${prefix}_SMTP_SECURE`], false),
      user,
      pass,
    },
    imap: {
      host: e[`${prefix}_IMAP_HOST`] ?? "imap.gmail.com",
      port: Number(e[`${prefix}_IMAP_PORT`] ?? 993),
      user: e[`${prefix}_IMAP_USER`] ?? user,
      pass: e[`${prefix}_IMAP_PASS`] ?? pass,
    },
    // Configured = we have an identity + an SMTP host to send through. Auth is
    // optional so a dev SMTP sink (Mailhog, no auth) works; real providers
    // (Gmail) supply user+pass and the transport uses them.
    configured: Boolean(from && e[`${prefix}_SMTP_HOST`]),
  };
}

export function allMailboxes(): MailboxConfig[] {
  return [
    buildMailbox("sales", "SALES", "Sales", true),
    buildMailbox("doctor", "DOCTOR", "Doctor", false),
  ];
}

export function getMailbox(id: MailboxId): MailboxConfig | undefined {
  return allMailboxes().find((m) => m.id === id);
}

export function configuredMailboxes(): MailboxConfig[] {
  return allMailboxes().filter((m) => m.configured);
}

/**
 * The mailboxes the inbound poller should actually read — configured, and
 * deduplicated by IMAP account.
 *
 * Two mailboxes pointed at the same inbox meant two pollers racing for the
 * same messages, and whichever won stamped its own mailboxId on them. The
 * Email tab filters by mailbox, so which thread a message landed in was
 * decided by a race: of 66 inbound emails filed under "doctor", 33 guests
 * had nothing left in the sales thread at all, and their Email tab looked
 * empty to whoever was working the lead.
 *
 * Keyed on host + user because that is what identifies an inbox — two
 * mailboxes may legitimately differ in From address while reading the same
 * account, and it is the READ side that duplicates work. The first one wins,
 * so "sales" (listed first, and the one that creates leads) keeps the inbox
 * and "doctor" stands down until it is given an account of its own.
 *
 * Sending is untouched: both mailboxes can still send, which is harmless —
 * two senders on one account produce one outbox, not two copies.
 */
export function pollableMailboxes(): MailboxConfig[] {
  const seen = new Set<string>();
  const out: MailboxConfig[] = [];
  for (const m of configuredMailboxes()) {
    if (!m.imap.host || !m.imap.user) continue;
    const key = `${m.imap.host.toLowerCase()}|${m.imap.user.trim().toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(m);
  }
  return out;
}

/** The mailboxes skipped by pollableMailboxes(), for an honest log line. */
export function duplicatePollMailboxes(): MailboxConfig[] {
  const polled = new Set(pollableMailboxes().map((m) => m.id));
  return configuredMailboxes().filter((m) => !polled.has(m.id));
}

/** The mailbox a given user sends from / owns. */
export function mailboxIdForRoles(roles: AppRole[]): MailboxId {
  return roles.includes("DOCTOR") ? "doctor" : "sales";
}

export function mailboxForRoles(roles: AppRole[]): MailboxConfig | undefined {
  return getMailbox(mailboxIdForRoles(roles));
}

/** Mailbox threads a user may view: admins see all configured; others see theirs. */
export function visibleMailboxIds(roles: AppRole[]): MailboxId[] {
  // Everyone sees every configured mailbox.
  //
  // This used to hand a non-admin exactly one mailbox, with no way to
  // switch — so a message filed under the other one was not merely filtered
  // out, it was unreachable. With both mailboxes reading one inbox that was
  // decided by a race, and a guest's whole email history could be invisible
  // to the person working their lead.
  //
  // `roles` is kept because the split is a real possibility, not a mistake:
  // the day the doctor mailbox gets its own account, who may read it is a
  // question worth asking again.
  void roles;
  return configuredMailboxes().map((m) => m.id);
}

/**
 * Sending is allowed for anyone holding `messaging.send` — every working
 * role (Admin, Manager, Doctor, Reception, Sales), and nobody read-only
 * (Staff, Viewer).
 *
 * This deliberately delegates to the permission table rather than listing
 * roles. It used to hardcode ADMIN/MANAGER/RECEPTION/DOCTOR, which silently
 * drifted when SALES was given `messaging.send`: that role could send
 * WhatsApp (guarded by the permission) but not email (guarded by this list),
 * with no reason a user could see. One source of truth avoids repeating that.
 */
export function canSendEmail(roles: AppRole[]): boolean {
  return can(roles, "messaging.send");
}
