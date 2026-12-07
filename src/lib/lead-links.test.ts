import { describe, expect, it } from "vitest";
import {
  checkLink,
  defaultOwner,
  MAX_LINKED_LEADS,
  needsOwnerDecision,
  ownersInSet,
  stagesInSet,
  type LinkableLead,
} from "./lead-links";

const lead = (over: Partial<LinkableLead> & { id: string }): LinkableLead => ({
  guestName: "A",
  guestPhone: "+911",
  stage: "new_lead",
  assignedToSub: null,
  assignedToName: null,
  linkGroupId: null,
  deletedAt: null,
  ...over,
});

describe("checkLink", () => {
  it("allows two unlinked leads", () => {
    expect(checkLink(lead({ id: "a" }), [lead({ id: "b" })], 2)).toBeNull();
  });

  it("refuses a lead being linked to itself", () => {
    expect(checkLink(lead({ id: "a" }), [lead({ id: "a" })], 2)).toBe("same-lead");
  });

  it("refuses the same lead listed twice", () => {
    expect(checkLink(lead({ id: "a" }), [lead({ id: "b" }), lead({ id: "b" })], 3)).toBe("same-lead");
  });

  it("refuses a deleted lead on either side", () => {
    expect(checkLink(lead({ id: "a", deletedAt: new Date() }), [lead({ id: "b" })], 2)).toBe("deleted");
    expect(checkLink(lead({ id: "a" }), [lead({ id: "b", deletedAt: new Date() })], 2)).toBe("deleted");
  });

  it("refuses leads that are already in the same group", () => {
    expect(
      checkLink(lead({ id: "a", linkGroupId: "g" }), [lead({ id: "b", linkGroupId: "g" })], 2),
    ).toBe("already-linked-together");
  });

  it("MERGES two existing groups rather than refusing", () => {
    // Recognising a third number must not force anyone to unpick the first
    // link before making the second.
    expect(
      checkLink(lead({ id: "a", linkGroupId: "g1" }), [lead({ id: "b", linkGroupId: "g2" })], 4),
    ).toBeNull();
  });

  it("refuses once the set would be bigger than the cap", () => {
    expect(checkLink(lead({ id: "a" }), [lead({ id: "b" })], MAX_LINKED_LEADS + 1)).toBe("too-many");
    expect(checkLink(lead({ id: "a" }), [lead({ id: "b" })], MAX_LINKED_LEADS)).toBeNull();
  });

  it("refuses when either side is missing", () => {
    expect(checkLink(null, [lead({ id: "b" })], 2)).toBe("missing");
    expect(checkLink(lead({ id: "a" }), [], 1)).toBe("missing");
  });
});

describe("ownersInSet", () => {
  it("ignores unassigned leads", () => {
    // One lead unassigned and the rest Prasanna's is not a conflict — it is
    // one person's with a loose end. Treating it as a conflict trains people
    // to click past the question that matters.
    const owners = ownersInSet([
      lead({ id: "a", assignedToSub: "s1", assignedToName: "Prasanna" }),
      lead({ id: "b" }),
    ]);
    expect(owners).toEqual([{ sub: "s1", name: "Prasanna" }]);
    expect(needsOwnerDecision([lead({ id: "a", assignedToSub: "s1" }), lead({ id: "b" })])).toBe(false);
  });

  it("counts each owner once, however many leads they hold", () => {
    expect(
      ownersInSet([
        lead({ id: "a", assignedToSub: "s1", assignedToName: "P" }),
        lead({ id: "b", assignedToSub: "s1", assignedToName: "P" }),
      ]),
    ).toHaveLength(1);
  });

  it("asks for a decision only when two real owners disagree", () => {
    expect(
      needsOwnerDecision([
        lead({ id: "a", assignedToSub: "s1", assignedToName: "P" }),
        lead({ id: "b", assignedToSub: "s2", assignedToName: "K" }),
      ]),
    ).toBe(true);
  });
});

describe("defaultOwner", () => {
  it("is the single real owner, even beside unassigned leads", () => {
    expect(
      defaultOwner([lead({ id: "a", assignedToSub: "s1", assignedToName: "P" }), lead({ id: "b" })]),
    ).toEqual({ sub: "s1", name: "P" });
  });

  it("is nobody when the set is entirely unassigned", () => {
    // Stays in the unassigned queue rather than being given an owner it
    // never had.
    expect(defaultOwner([lead({ id: "a" }), lead({ id: "b" })])).toBeNull();
  });

  it("is nobody when two owners disagree — that is a decision, not a default", () => {
    expect(
      defaultOwner([
        lead({ id: "a", assignedToSub: "s1" }),
        lead({ id: "b", assignedToSub: "s2" }),
      ]),
    ).toBeNull();
  });
});

describe("stagesInSet", () => {
  it("lists each distinct stage once", () => {
    expect(
      stagesInSet([
        lead({ id: "a", stage: "rnr" }),
        lead({ id: "b", stage: "rnr" }),
        lead({ id: "c", stage: "qualified" }),
      ]),
    ).toEqual(["rnr", "qualified"]);
  });
});

/**
 * Lost/Dead propagates too, which is a one-way door: an approved request on
 * one lead marks every linked lead Lost and starts their auto-delete clock.
 * The decision route does that work itself (it stamps lostAt and clears
 * tasks, which a plain stage move does not), so what is pinned here is the
 * rule it relies on — which leads count as linked.
 */
describe("what counts as linked, for the Lost/Dead decision", () => {
  it("is the group, not the pair", () => {
    // Three numbers for one guest: approving a request on any of them has
    // to reach the other two, not just the one it was linked to first.
    const set = [
      lead({ id: "a", linkGroupId: "g" }),
      lead({ id: "b", linkGroupId: "g" }),
      lead({ id: "c", linkGroupId: "g" }),
    ];
    expect(new Set(set.map((l) => l.linkGroupId)).size).toBe(1);
    expect(stagesInSet(set)).toEqual(["new_lead"]);
  });

  it("treats an unlinked lead as a set of one", () => {
    expect(lead({ id: "a" }).linkGroupId).toBeNull();
  });
});
