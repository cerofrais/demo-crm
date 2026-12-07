import { afterEach, describe, expect, it } from "vitest";
import { duplicatePollMailboxes, pollableMailboxes, visibleMailboxIds } from "./mailboxes";

/**
 * Two mailboxes pointed at one inbox meant two pollers racing for the same
 * messages, and whichever won stamped its own mailboxId. Because the Email
 * tab filters by mailbox, that race decided which thread a guest's email
 * appeared in — 66 inbound emails ended up filed under "doctor", and for 33
 * guests the sales thread was left empty.
 */
const KEYS = [
  "SALES_FROM", "SALES_SMTP_HOST", "SALES_SMTP_USER", "SALES_IMAP_HOST", "SALES_IMAP_USER",
  "DOCTOR_FROM", "DOCTOR_SMTP_HOST", "DOCTOR_SMTP_USER", "DOCTOR_IMAP_HOST", "DOCTOR_IMAP_USER",
];
const saved = new Map(KEYS.map((k) => [k, process.env[k]]));

afterEach(() => {
  for (const [k, v] of saved) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

function configure(sales: string, doctor: string | null) {
  process.env.SALES_FROM = `Tre <${sales}>`;
  process.env.SALES_SMTP_HOST = "smtp.gmail.com";
  process.env.SALES_SMTP_USER = sales;
  process.env.SALES_IMAP_HOST = "imap.gmail.com";
  process.env.SALES_IMAP_USER = sales;
  if (doctor === null) {
    for (const k of KEYS.filter((k) => k.startsWith("DOCTOR_"))) delete process.env[k];
    return;
  }
  process.env.DOCTOR_FROM = `Tre <${doctor}>`;
  process.env.DOCTOR_SMTP_HOST = "smtp.gmail.com";
  process.env.DOCTOR_SMTP_USER = doctor;
  process.env.DOCTOR_IMAP_HOST = "imap.gmail.com";
  process.env.DOCTOR_IMAP_USER = doctor;
}

describe("pollableMailboxes", () => {
  it("polls one inbox once when both mailboxes share an account", () => {
    configure("hello@trewellness.in", "hello@trewellness.in");
    expect(pollableMailboxes().map((m) => m.id)).toEqual(["sales"]);
    // Sales wins because it is listed first and is the one that creates
    // leads — a tie has to be broken the same way every time, or which
    // mailbox owns the inbox changes on a restart.
    expect(duplicatePollMailboxes().map((m) => m.id)).toEqual(["doctor"]);
  });

  it("polls both when they are genuinely different accounts", () => {
    configure("hello@trewellness.in", "doctor@trewellness.in");
    expect(pollableMailboxes().map((m) => m.id)).toEqual(["sales", "doctor"]);
    expect(duplicatePollMailboxes()).toEqual([]);
  });

  it("ignores case and padding when deciding they are the same inbox", () => {
    configure("hello@trewellness.in", " HELLO@Trewellness.IN ");
    expect(pollableMailboxes().map((m) => m.id)).toEqual(["sales"]);
  });

  it("is unbothered by a mailbox that is not configured at all", () => {
    configure("hello@trewellness.in", null);
    expect(pollableMailboxes().map((m) => m.id)).toEqual(["sales"]);
    expect(duplicatePollMailboxes()).toEqual([]);
  });
});

describe("visibleMailboxIds", () => {
  it("shows every configured mailbox to every role", () => {
    // A non-admin used to get exactly one mailbox with no way to switch, so
    // a message filed under the other was unreachable rather than merely
    // filtered out.
    configure("hello@trewellness.in", "doctor@trewellness.in");
    for (const roles of [["ADMIN"], ["SALES"], ["RECEPTION"], ["DOCTOR"], ["STAFF"]] as const) {
      expect(visibleMailboxIds([...roles]), roles[0]).toEqual(["sales", "doctor"]);
    }
  });

  it("never offers a mailbox that is not configured", () => {
    configure("hello@trewellness.in", null);
    expect(visibleMailboxIds(["ADMIN"])).toEqual(["sales"]);
  });
});
