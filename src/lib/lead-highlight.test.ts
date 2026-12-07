import { describe, expect, it } from "vitest";
import { leadHighlight } from "./lead-highlight";
import type { EnquiryDTO } from "./types";

const NOW = Date.parse("2026-10-30T10:00:00+05:30");
const iso = (hoursFromNow: number) => new Date(NOW + hoursFromNow * 3600_000).toISOString();

type Item = EnquiryDTO["openTasks"]["items"][number];

const task = (over: Partial<Item> = {}): Item => ({
  id: "t1",
  title: "Read the new comment from Dr Rao",
  dueAt: iso(6),
  kind: "remark_followup",
  ...over,
});

/** `items` soonest-due first, as getOpenTasksBatch hands them over. */
const lead = (items: Item[], remarkFollowup = items.some((t) => t.kind === "remark_followup")) =>
  ({ openTasks: { count: items.length, items, remarkFollowup } }) satisfies Pick<
    EnquiryDTO,
    "openTasks"
  >;

describe("leadHighlight", () => {
  it("leaves a lead with no tasks alone", () => {
    expect(leadHighlight(lead([]), NOW)).toBeNull();
  });

  it("outlines a lead carrying an unread remark in amber", () => {
    const h = leadHighlight(lead([task()]), NOW);
    expect(h?.tone).toBe("remark");
    expect(h?.cardClassName).toContain("amber");
    expect(h?.rowBarClassName).toContain("amber");
    // Names who wrote it, so the hover says more than the colour.
    expect(h?.title).toContain("Dr Rao");
  });

  it("turns rose once the remark's own task time has come up", () => {
    const h = leadHighlight(lead([task({ dueAt: iso(-1) })]), NOW);
    expect(h?.tone).toBe("due");
    expect(h?.cardClassName).toContain("rose");
    expect(h?.rowClassName).toContain("rose");
    expect(h?.title).toContain("came due");
  });

  it("turns rose on a task time set by hand, not just the remark's own", () => {
    const h = leadHighlight(
      lead([
        task({ id: "t0", title: "Call back at 4", kind: "follow_up", dueAt: iso(-0.5) }),
        task(),
      ]),
      NOW,
    );
    expect(h?.tone).toBe("due");
    // Still says which note is waiting, not just what is late.
    expect(h?.title).toContain("Dr Rao");
  });

  it("stays amber while every task on the lead is still in the future", () => {
    const h = leadHighlight(lead([task({ dueAt: iso(1) }), task({ id: "t2", dueAt: iso(2) })]), NOW);
    expect(h?.tone).toBe("remark");
  });

  it("stays amber when nothing on the lead has a due date at all", () => {
    const h = leadHighlight(lead([task({ dueAt: null })]), NOW);
    expect(h?.tone).toBe("remark");
  });

  it("outlines a lead whose only task is ordinary work, in a quieter blue", () => {
    const h = leadHighlight(
      lead([task({ kind: "follow_up", title: "Call back Friday", dueAt: iso(30) })]),
      NOW,
    );
    expect(h?.tone).toBe("task");
    expect(h?.cardClassName).toContain("sky");
    expect(h?.rowClassName).toContain("sky");
    expect(h?.title).toContain("1 pending task");
    expect(h?.title).toContain("Call back Friday");
  });

  it("outlines an undated pending task too", () => {
    expect(leadHighlight(lead([task({ kind: "follow_up", dueAt: null })]), NOW)?.tone).toBe("task");
  });

  it("counts a pending doctor review or payment chase, not just follow-ups", () => {
    for (const kind of ["doctor_review", "payment_pending"]) {
      expect(leadHighlight(lead([task({ kind, dueAt: iso(5) })]), NOW)?.tone).toBe("task");
    }
  });

  it("turns rose when the only task is ordinary work that has come due", () => {
    const h = leadHighlight(
      lead([
        task({ id: "a", kind: "follow_up", title: "Call back at 4", dueAt: iso(-3) }),
        task({ id: "b", kind: "follow_up", title: "Send brochure", dueAt: iso(4) }),
      ]),
      NOW,
    );
    expect(h?.tone).toBe("due");
    expect(h?.title).toContain("Call back at 4");
    expect(h?.title).toContain("came due");
    expect(h?.title).toContain("2 pending tasks");
  });

  it("lets an unread remark outrank plain pending work while nothing is due", () => {
    const h = leadHighlight(
      lead([task({ id: "a", kind: "follow_up", title: "Call", dueAt: iso(1) }), task({ dueAt: iso(6) })]),
      NOW,
    );
    expect(h?.tone).toBe("remark");
  });

  it("pluralises the pending count", () => {
    const h = leadHighlight(
      lead([task({ id: "a", kind: "follow_up", dueAt: iso(1) }), task({ id: "b", kind: "follow_up", dueAt: iso(2) })]),
      NOW,
    );
    expect(h?.title).toContain("2 pending tasks");
  });

  it("still outlines when the remark task fell outside the previewed five", () => {
    // remarkFollowup is counted server-side over every open task, so a lead
    // with six sooner-due tasks is still outlined — with a generic title.
    const items = [0, 1, 2, 3, 4].map((i) =>
      task({ id: `t${i}`, kind: "follow_up", title: `Call ${i}`, dueAt: iso(i + 1) }),
    );
    const h = leadHighlight(lead(items, true), NOW);
    expect(h?.tone).toBe("remark");
    expect(h?.title).toContain("waiting on this lead");
  });
});
