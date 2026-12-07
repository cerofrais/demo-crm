import { beforeEach, describe, expect, it, vi } from "vitest";
import { closeStageReminders, nextEightAmIst, RNR_TASK_PREFIX } from "./tasks";

type TaskWhere = { enquiryId: string; status: string; OR: Record<string, unknown>[] };
const updateMany = vi.fn(async (_args: { where: TaskWhere }) => ({ count: 0 }));
vi.mock("./prisma", () => ({
  prisma: { task: { updateMany: (args: { where: TaskWhere }) => updateMany(args) } },
}));

/**
 * The Payment Pending chase is due at 08:00 IST. Built from a local-time
 * constructor it would follow the SERVER's timezone and land at 08:00 UTC —
 * 13:30 IST, well past the morning it exists for — so the offset is applied
 * explicitly and pinned here.
 */
describe("nextEightAmIst", () => {
  const istHour = (d: Date) =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d);

  it("always lands on 08:00 IST", () => {
    for (const iso of [
      "2026-09-08T00:00:00Z",
      "2026-09-08T06:00:00Z",
      "2026-09-08T18:45:00Z",
      "2026-09-08T23:59:59Z",
    ]) {
      expect(istHour(nextEightAmIst(new Date(iso)))).toBe("08:00");
    }
  });

  it("is 02:30 UTC — the same calendar day, since IST is UTC+5:30", () => {
    expect(nextEightAmIst(new Date("2026-09-08T00:00:00Z")).toISOString()).toBe(
      "2026-09-08T02:30:00.000Z",
    );
  });

  it("uses today's 8am when it is still ahead", () => {
    // 01:00 UTC is 06:30 IST — this morning's 8am has not happened yet.
    expect(nextEightAmIst(new Date("2026-09-08T01:00:00Z")).toISOString()).toBe(
      "2026-09-08T02:30:00.000Z",
    );
  });

  it("rolls to tomorrow once 8am has passed", () => {
    // 03:00 UTC is 08:30 IST — this morning is gone.
    expect(nextEightAmIst(new Date("2026-09-08T03:00:00Z")).toISOString()).toBe(
      "2026-09-09T02:30:00.000Z",
    );
  });

  it("treats exactly 8am as passed rather than scheduling for right now", () => {
    expect(nextEightAmIst(new Date("2026-09-08T02:30:00Z")).toISOString()).toBe(
      "2026-09-09T02:30:00.000Z",
    );
  });

  it("rolls the month and year over correctly", () => {
    expect(nextEightAmIst(new Date("2026-09-30T12:00:00Z")).toISOString()).toBe(
      "2026-10-01T02:30:00.000Z",
    );
    expect(nextEightAmIst(new Date("2026-12-31T12:00:00Z")).toISOString()).toBe(
      "2027-01-01T02:30:00.000Z",
    );
  });
});

/**
 * What the sweep clears, and — far more important — what it leaves alone. A
 * stage move is a routine action taken dozens of times a day; anything this
 * closes by mistake is closed quietly, on somebody else's lead.
 */
describe("closeStageReminders", () => {
  beforeEach(() => updateMany.mockClear());

  const whereOf = () => updateMany.mock.calls[0]![0];

  it("closes the payment chase once the lead is out of Payment Pending", async () => {
    await closeStageReminders("e1", "converted");
    const { where } = whereOf();
    expect(where.enquiryId).toBe("e1");
    expect(where.status).toBe("open");
    expect(where.OR).toContainEqual({ kind: "payment_pending" });
  });

  it("spares the chase while the lead is still in Payment Pending", async () => {
    await closeStageReminders("e1", "payment_received");
    expect(whereOf().where.OR).not.toContainEqual({ kind: "payment_pending" });
  });

  it("closes the RNR cadence once the lead is out of RNR", async () => {
    await closeStageReminders("e1", "qualified");
    expect(whereOf().where.OR).toContainEqual({
      kind: "follow_up",
      title: { startsWith: RNR_TASK_PREFIX },
    });
  });

  it("spares the cadence while the lead is still in RNR", async () => {
    await closeStageReminders("e1", "rnr");
    expect(whereOf().where.OR).not.toContainEqual(
      expect.objectContaining({ kind: "follow_up" }),
    );
  });

  it("never touches a follow-up somebody added by hand", async () => {
    // A manual task and an RNR cadence task are BOTH kind `follow_up` — the
    // title prefix is the only thing separating them, so every follow_up
    // branch has to carry it or real work disappears on a drag.
    await closeStageReminders("e1", "booking_confirmed");
    for (const branch of whereOf().where.OR) {
      if (branch.kind === "follow_up") expect(branch.title).toEqual({ startsWith: RNR_TASK_PREFIX });
    }
  });

  it("never touches a doctor review or a deletion approval", async () => {
    // A doctor review is a clinical gate resolved by the doctor's decision,
    // and a deletion approval is an audit record. Neither is a reminder, and
    // neither may be cleared by a card being dragged.
    for (const stage of ["new_lead", "rnr", "payment_received", "converted", "lost"] as const) {
      updateMany.mockClear();
      await closeStageReminders("e1", stage);
      const kinds = whereOf().where.OR.map((b) => b.kind);
      expect(kinds).not.toContain("doctor_review");
      expect(kinds).not.toContain("deletion_approval");
    }
  });
});
