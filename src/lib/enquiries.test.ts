import { describe, expect, it } from "vitest";
import { matchesRnrFilter, newerOfMessageOrTask } from "./enquiries";

describe("matchesRnrFilter", () => {
  it("buckets a standard 3-call cadence", () => {
    expect(matchesRnrFilter({ done: 0, total: 3 }, "none")).toBe(true);
    expect(matchesRnrFilter({ done: 1, total: 3 }, "partial")).toBe(true);
    expect(matchesRnrFilter({ done: 3, total: 3 }, "all")).toBe(true);
  });

  it("'open' is everything still outstanding", () => {
    expect(matchesRnrFilter({ done: 0, total: 3 }, "open")).toBe(true);
    expect(matchesRnrFilter({ done: 2, total: 3 }, "open")).toBe(true);
    expect(matchesRnrFilter({ done: 3, total: 3 }, "open")).toBe(false);
  });

  // A lead that re-enters RNR gets a second cadence — production already has
  // leads on 6 follow-ups. Counting to a hard-coded 3 would report one of
  // these, half-worked, as complete.
  it("handles a re-entered lead with more than 3 follow-ups", () => {
    expect(matchesRnrFilter({ done: 3, total: 6 }, "all")).toBe(false);
    expect(matchesRnrFilter({ done: 3, total: 6 }, "partial")).toBe(true);
    expect(matchesRnrFilter({ done: 3, total: 6 }, "open")).toBe(true);
    expect(matchesRnrFilter({ done: 6, total: 6 }, "all")).toBe(true);
  });

  it("the buckets don't overlap", () => {
    for (const p of [{ done: 0, total: 3 }, { done: 2, total: 3 }, { done: 3, total: 3 }]) {
      const hits = ["none", "partial", "all"].filter((f) => matchesRnrFilter(p, f));
      expect(hits).toHaveLength(1);
    }
  });

  // Never scheduled is not the same as scheduled and ignored.
  it("excludes a lead with no follow-up tasks at all", () => {
    for (const f of ["none", "partial", "all", "open"]) {
      expect(matchesRnrFilter(null, f)).toBe(false);
      expect(matchesRnrFilter({ done: 0, total: 0 }, f)).toBe(false);
    }
  });

  it("ignores a nonsense filter value rather than matching everything", () => {
    expect(matchesRnrFilter({ done: 3, total: 3 }, "banana")).toBe(false);
  });
});

/**
 * What the notification dropdown says about a flagged lead.
 *
 * The message used to win outright whenever the guest had ever written in,
 * with no time bound — so a lead flagged by a task showed a WhatsApp message
 * from last week and said nothing about the task. Harmless while the only
 * task that flagged a lead was an RNR call scheduled seconds after the
 * guest's message; not harmless now that an Admin's remark raises one.
 */
describe("newerOfMessageOrTask", () => {
  const msg = (iso: string) => ({ createdAt: new Date(iso), body: "hi" });
  const task = (iso: string) => ({ createdAt: new Date(iso), title: "Read the new remark from Harsha" });

  it("shows the remark task raised today over a message from last week", () => {
    const out = newerOfMessageOrTask(msg("2026-10-20T10:00:00Z"), task("2026-10-28T09:00:00Z"));
    expect(out.task?.title).toContain("Read the new remark");
    // Dropped on purpose: the dropdown reads `message` to decide which
    // channel tab to open, so a row that is about a task must carry none or
    // it would open the wrong place.
    expect(out.message).toBeNull();
  });

  it("still shows a guest's reply when that is the newest thing", () => {
    const out = newerOfMessageOrTask(msg("2026-10-28T11:00:00Z"), task("2026-10-28T09:00:00Z"));
    expect(out.message?.body).toBe("hi");
    expect(out.task).toBeNull();
  });

  it("copes with either side missing", () => {
    expect(newerOfMessageOrTask(msg("2026-10-28T11:00:00Z"), undefined).message).not.toBeNull();
    expect(newerOfMessageOrTask(undefined, task("2026-10-28T11:00:00Z")).task).not.toBeNull();
    expect(newerOfMessageOrTask(undefined, undefined)).toEqual({ message: null, task: null });
  });
});
