import { describe, expect, it } from "vitest";
import { isReplyOnGuestsOwnLine, replyLineProblem } from "./whatsapp-reply-line";

const CLOUD = { phoneNumber: "+918712623061", integration: "cloud_api", label: "Trē Wellness (Cloud API)", guestWrote: true };
const LINE_60 = { phoneNumber: "+918712623060", integration: "baileys" };
const LINE_61 = { phoneNumber: "+918712623061", integration: "cloud_api" };
const LINE_52 = { phoneNumber: "+918977766852", integration: "baileys" };
/** Same official line, but WE opened the thread and the guest never answered. */
const CLOUD_WE_OPENED = { ...CLOUD, guestWrote: false };

describe("replyLineProblem", () => {
  it("refuses another line once the guest wrote to the official number", () => {
    // The real case: an enquiry arrived on 61 on 9 Oct and was answered from
    // 60 the next morning.
    expect(replyLineProblem(CLOUD, LINE_60)).toMatch(/official WhatsApp number/i);
    expect(replyLineProblem(CLOUD, LINE_52)).toMatch(/official WhatsApp number/i);
  });

  it("allows the official line itself", () => {
    expect(replyLineProblem(CLOUD, LINE_61)).toBeNull();
  });

  it("compares the number, not the row", () => {
    // A re-paired line gets a fresh row every time; this deployment has had
    // twelve rows for three real numbers.
    expect(replyLineProblem(CLOUD, { phoneNumber: "918712623061", integration: "cloud_api" })).toBeNull();
  });

  it("leaves QR-paired conversations to the composer's warning", () => {
    // Untidy, not broken — Meta's window and quality rating are per Cloud API
    // number, which is what makes that one a refusal instead.
    const on60 = { phoneNumber: "+918712623060", integration: "baileys", label: "8712023060" };
    expect(replyLineProblem(on60, LINE_52)).toBeNull();
  });

  it("leaves an outbound-first conversation open", () => {
    expect(replyLineProblem(null, LINE_60)).toBeNull();
  });

  it("lets an ADMIN move the conversation to another line", () => {
    // The lock catches a rep answering from a second number by accident —
    // the guest sees a stranger and the thread splits. An admin switching
    // deliberately is a decision, and they are the ones who have to make it
    // when a line goes down or a number is retired. Locked out, the only
    // people who could put a conversation right were the only ones
    // forbidden from doing it.
    expect(replyLineProblem(CLOUD, LINE_60, { isAdmin: true })).toBeNull();
    expect(replyLineProblem(CLOUD, LINE_52, { isAdmin: true })).toBeNull();
  });

  it("still holds everyone else, including on an outbound-first thread", () => {
    expect(replyLineProblem(CLOUD, LINE_60, { isAdmin: false })).toMatch(/official WhatsApp number/i);
    expect(replyLineProblem(CLOUD_WE_OPENED, LINE_60, {})).toMatch(/official WhatsApp number/i);
  });
});

describe("isReplyOnGuestsOwnLine", () => {
  it("is true only for a reply on the very line the guest wrote to", () => {
    // What lets a Front Office rep answer a 61 thread without holding
    // messaging.cloudApi — the permission keeps outbound-first use of the
    // official number with senior staff, and pushing a rep onto a different
    // line is the one outcome worse than letting them use it.
    expect(isReplyOnGuestsOwnLine(CLOUD, LINE_61)).toBe(true);
  });

  it("is false for any other line, and for a conversation they never started", () => {
    expect(isReplyOnGuestsOwnLine(CLOUD, LINE_60)).toBe(false);
    expect(isReplyOnGuestsOwnLine(null, LINE_61)).toBe(false);
    // A guest who wrote to a QR-paired line grants no claim on the official
    // one — that would be a way to reach 61 without the permission.
    const on60 = { phoneNumber: "+918712623060", integration: "baileys", guestWrote: true };
    expect(isReplyOnGuestsOwnLine(on60, LINE_61)).toBe(false);
  });

  it("is false on a 61 thread WE opened that the guest has not answered", () => {
    // Staff and Front Office can reply on the official line, not open one.
    // An outreach somebody else sent that the guest has never answered is an
    // opening, not a reply — and outside the 24-hour window it could only go
    // out as a marketing template, which is exactly what messaging.cloudApi
    // reserves for senior staff.
    expect(isReplyOnGuestsOwnLine(CLOUD_WE_OPENED, LINE_61)).toBe(false);
  });

  it("still locks that thread to 61 for everyone, though", () => {
    // Who may send and which line it goes from are different questions. An
    // outbound-first 61 conversation is still answered on 61 by whoever
    // answers it — the guest has seen that number and no other.
    expect(replyLineProblem(CLOUD_WE_OPENED, LINE_60)).toMatch(
      /official WhatsApp number/i,
    );
    expect(replyLineProblem(CLOUD_WE_OPENED, LINE_61)).toBeNull();
  });
});
