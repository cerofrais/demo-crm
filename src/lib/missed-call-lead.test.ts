import { describe, expect, it } from "vitest";
import { MISSED_CALL_TAG, MISSED_STATUSES } from "./calls";
import { isSystemTag, mergeLeadTags, tagCategory } from "./lead-tags";
import type { CallStatus } from "@prisma/client";

/**
 * Which inbound calls become a lead.
 *
 * The rule the hangup webhook applies, pinned here because the webhook
 * itself is hard to exercise and the failure it fixes was silent: a call
 * Plivo never answered left no row at all, so a caller who rang and gave up
 * was invisible in the CRM while sitting plainly in Plivo's log.
 */
const worthALead = (status: CallStatus) =>
  status === "completed" || MISSED_STATUSES.includes(status);

describe("a call worth a lead", () => {
  it("includes every status the Calls screen files under missed", () => {
    // The whole point of the change: somebody who rang, waited and gave up
    // wanted to talk to us. Whether it turns out to be a wrong number is a
    // judgement for whoever picks it up, not one made by discarding it.
    for (const s of ["no_answer", "voicemail", "failed"] as CallStatus[]) {
      expect(worthALead(s), s).toBe(true);
    }
  });

  it("includes an answered call, as before", () => {
    expect(worthALead("completed")).toBe(true);
  });

  it("excludes a call still in flight", () => {
    // These fire mid-call — the <Dial> action callback runs with the caller
    // still on the line. A lead raised then would be raised again when the
    // call actually ends.
    for (const s of ["initiated", "ringing", "connected"] as CallStatus[]) {
      expect(worthALead(s), s).toBe(false);
    }
  });

  it("agrees with the Calls screen about what 'missed' means", () => {
    // If someone adds a fourth missed status, it becomes lead-worthy here
    // too rather than being quietly dropped.
    expect([...MISSED_STATUSES].sort()).toEqual(["failed", "no_answer", "voicemail"]);
  });
});

/**
 * Which calls open a lead, keyed on what the call is ATTACHED to.
 *
 * The rule the hangup webhook applies. It used to ask whether the call had
 * a guest, which assumed a guest always has a lead — and thousands do not,
 * left behind by bulk imports and guest-only captures. inbound-answer
 * matches a caller by phone and stamps guestId, so those calls looked
 * handled and opened nothing.
 */
const opensALead = (call: { guestId: string | null; enquiryId: string | null }) =>
  !call.enquiryId;

describe("a call that should open a lead", () => {
  it("does when the caller is a stranger", () => {
    expect(opensALead({ guestId: null, enquiryId: null })).toBe(true);
  });

  it("does when the guest exists but has no lead", () => {
    // Sravanthi Ella Siri: guest on file since August, zero enquiries, rang
    // for 3m40s and never reached the board.
    expect(opensALead({ guestId: "g1", enquiryId: null })).toBe(true);
  });

  it("does NOT when the call already belongs to a lead", () => {
    // An existing lead's caller keeps their ticket — a second one for the
    // same person is the duplicate this guard exists to prevent.
    expect(opensALead({ guestId: "g1", enquiryId: "e1" })).toBe(false);
  });
});

/**
 * The tag a missed call leaves on the card.
 *
 * Three leads on 29 Oct — 9000652517, 9032913357, 7009064176 — came in as
 * missed calls and were indistinguishable on the board from leads opened by
 * a real conversation. The tag says which is which, and is removable the
 * moment somebody has actually spoken to the caller.
 */
describe("the missed-call tag", () => {
  it("is a custom tag, so a rep can take it off", () => {
    // The reason it is not a system tag: mergeLeadTags recomputes those from
    // the data on every save, so a removed one reappears. This assertion is
    // the whole contract — if MISSED_CALL_TAG ever gains a system prefix,
    // "remove the tag" silently stops working.
    expect(isSystemTag(MISSED_CALL_TAG)).toBe(false);
    expect(tagCategory(MISSED_CALL_TAG)).toBe("custom");
  });

  it("survives a recompute of the lead's system tags", () => {
    const persisted = ["source:phone", MISSED_CALL_TAG];
    const merged = mergeLeadTags(persisted, { phone: "+919032913357" }, { source: "phone" });
    expect(merged).toContain(MISSED_CALL_TAG);
  });

  it("stays gone once removed", () => {
    // Removal is just dropping it from the persisted list; nothing puts it
    // back, which is what distinguishes it from `foreign` or `source:phone`.
    const merged = mergeLeadTags(["source:phone"], { phone: "+919032913357" }, { source: "phone" });
    expect(merged).not.toContain(MISSED_CALL_TAG);
  });

  it("does not drag an Indian mobile into the foreign bucket", () => {
    // The bug that came with these three leads: the hangup webhook wrote
    // Plivo's bare digits to customerPhone, so the guest's phone had no "+"
    // and every one of them was tagged foreign.
    const merged = mergeLeadTags([MISSED_CALL_TAG], { phone: "+919032913357" }, { source: "phone" });
    expect(merged).not.toContain("foreign");
    // Unnormalized, which is exactly what was stored, it IS foreign — the
    // tag is right, the phone was wrong.
    const unnormalized = mergeLeadTags([], { phone: "919032913357" }, { source: "phone" });
    expect(unnormalized).toContain("foreign");
  });
});
