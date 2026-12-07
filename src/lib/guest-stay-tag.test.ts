import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  guestFindUnique: vi.fn(),
  guestUpdate: vi.fn(async () => ({})),
  enquiryCount: vi.fn(),
  addGuestTag: vi.fn(async () => ["stay"]),
}));
vi.mock("./prisma", () => ({
  prisma: { guest: { findUnique: m.guestFindUnique, update: m.guestUpdate }, enquiry: { count: m.enquiryCount } },
}));
vi.mock("./tags-service", () => ({ addGuestTag: m.addGuestTag }));

import { STAY_TAG, refreshGuestVisited } from "./guest-visits";

/** First count() is the Booking Confirmed / Converted one, second is Converted alone. */
const counts = (visited: number, converted: number) => {
  m.enquiryCount.mockReset();
  m.enquiryCount.mockImplementation(async ({ where }: { where: { stage: unknown } }) =>
    where.stage === "converted" ? converted : visited,
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  m.guestFindUnique.mockResolvedValue({ isReturning: false, tags: [] });
});

describe("the stay tag", () => {
  it("is called `stay`", () => {
    expect(STAY_TAG).toBe("stay");
  });

  it("goes on a guest whose lead has converted", async () => {
    counts(1, 1);
    await refreshGuestVisited("g1");
    expect(m.addGuestTag).toHaveBeenCalledWith("g1", "stay", "system");
  });

  it("does not go on a guest who is only booked — they have not stayed yet", async () => {
    counts(1, 0);
    await refreshGuestVisited("g1");
    expect(m.addGuestTag).not.toHaveBeenCalled();
  });

  it("is not added twice", async () => {
    m.guestFindUnique.mockResolvedValue({ isReturning: true, tags: ["stay"] });
    counts(1, 1);
    await refreshGuestVisited("g1");
    expect(m.addGuestTag).not.toHaveBeenCalled();
  });

  it("is never taken off when the lead leaves Converted", async () => {
    m.guestFindUnique.mockResolvedValue({ isReturning: true, tags: ["stay", "other"] });
    counts(0, 0);
    await refreshGuestVisited("g1");
    expect(m.addGuestTag).not.toHaveBeenCalled();
    // The returning flag may reset, but nothing here edits the guest's tags.
    for (const call of m.guestUpdate.mock.calls) {
      expect((call as unknown[])[0]).not.toHaveProperty("data.tags");
    }
  });

  it("still keeps the returning flag in step", async () => {
    counts(1, 1);
    await refreshGuestVisited("g1");
    expect(m.guestUpdate).toHaveBeenCalledWith({ where: { id: "g1" }, data: { isReturning: true } });
  });
});
