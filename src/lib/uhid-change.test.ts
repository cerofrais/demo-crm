/** Correcting a UHID: who it may not collide with, and what happens to the running series. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { changeUhid } from "./uhid";
import { prisma } from "./prisma";

const tx = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  idCounter: { upsert: vi.fn(), update: vi.fn() },
  guest: { findFirst: vi.fn(), update: vi.fn() },
  activity: { create: vi.fn() },
}));
vi.mock("./prisma", () => ({ prisma: { $transaction: vi.fn(async (run: (t: unknown) => unknown) => run(tx)) } }));
vi.mock("./logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

const actor = { sub: "u1", role: "ADMIN", name: "Admin" };

beforeEach(() => {
  vi.clearAllMocks();
  tx.$queryRaw.mockResolvedValue([{ uhid: "TREH-202612000004" }]);
  tx.idCounter.upsert.mockResolvedValue({ value: 10 });
  tx.guest.findFirst.mockResolvedValue(null);
});

describe("changeUhid", () => {
  it("corrects the month and records both numbers", async () => {
    await expect(changeUhid("g1", " treh-202611000004 ", actor)).resolves.toEqual({ uhid: "TREH-202611000004", changed: true });
    expect(tx.guest.update).toHaveBeenCalledWith(expect.objectContaining({ data: { uhid: "TREH-202611000004" } }));
    expect(tx.activity.create.mock.calls[0][0].data).toMatchObject({
      actionType: "uhid_changed", metadata: { from: "TREH-202612000004", uhid: "TREH-202611000004" },
    });
    expect(tx.idCounter.update).not.toHaveBeenCalled();
  });

  it("refuses anything that is not a UHID, without opening a transaction", async () => {
    for (const bad of ["", "TREH-202613000001", "TREH-20261200001", "ABCD-202612000001", "TREH-202612000000"]) {
      await expect(changeUhid("g1", bad, actor), bad).rejects.toMatchObject({ code: "BAD_UHID" });
    }
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("refuses another guest's number, even under a different month", async () => {
    tx.guest.findFirst.mockResolvedValue({ fullName: "Asha", uhid: "TREH-202701000007" });
    await expect(changeUhid("g1", "TREH-202612000007", actor)).rejects.toMatchObject({ code: "UHID_TAKEN" });
    expect(tx.guest.findFirst.mock.calls[0][0].where).toEqual({ id: { not: "g1" }, uhid: { endsWith: "000007" } });
    expect(tx.guest.update).not.toHaveBeenCalled();
  });

  it("asks before skipping ahead, then moves the series past the number", async () => {
    await expect(changeUhid("g1", "TREH-202612000250", actor)).rejects.toMatchObject({ code: "CONFIRM_REQUIRED" });
    expect(tx.guest.update).not.toHaveBeenCalled();
    await changeUhid("g1", "TREH-202612000250", actor, { confirmAhead: true });
    expect(tx.idCounter.update).toHaveBeenCalledWith(expect.objectContaining({ data: { value: 250 } }));
  });

  it("does nothing when unchanged, and needs a UHID to correct", async () => {
    await expect(changeUhid("g1", "TREH-202612000004", actor)).resolves.toMatchObject({ changed: false });
    expect(tx.activity.create).not.toHaveBeenCalled();
    tx.$queryRaw.mockResolvedValue([{ uhid: null }]);
    await expect(changeUhid("g1", "TREH-202612000005", actor)).rejects.toMatchObject({ code: "NO_UHID" });
  });
});
