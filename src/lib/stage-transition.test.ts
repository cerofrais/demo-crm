import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyStageTransition } from "./stage-transition";

const activityCreate = vi.fn();
const referralUpdate = vi.fn();
const createFollowUpTasks = vi.fn();
const createDoctorReviewTask = vi.fn();
const createPaymentPendingTask = vi.fn();
const closeStageReminders = vi.fn();

const enquiryFindMany = vi.fn(async () => [] as unknown[]);
const enquiryUpdate = vi.fn();
vi.mock("./prisma", () => ({
  prisma: {
    activity: { create: (...a: unknown[]) => activityCreate(...a) },
    referralCode: { update: (...a: unknown[]) => referralUpdate(...a) },
    enquiry: {
      findMany: (...a: unknown[]) => enquiryFindMany(...(a as [])),
      update: (...a: unknown[]) => enquiryUpdate(...a),
    },
  },
}));
vi.mock("./tasks", () => ({
  createFollowUpTasks: (...a: unknown[]) => createFollowUpTasks(...a),
  createDoctorReviewTask: (...a: unknown[]) => createDoctorReviewTask(...a),
  createPaymentPendingTask: (...a: unknown[]) => createPaymentPendingTask(...a),
  closeStageReminders: (...a: unknown[]) => closeStageReminders(...a),
}));

const base = {
  enquiryId: "e1",
  guestId: "g1",
  guestName: "Nandita Madhav",
  assignedToSub: "owner-sub",
  actor: { sub: "actor-sub", role: "MANAGER", name: "Kruthika P" },
};

beforeEach(() => {
  activityCreate.mockReset();
  referralUpdate.mockReset();
  createFollowUpTasks.mockReset();
  createDoctorReviewTask.mockReset();
  createPaymentPendingTask.mockReset();
  closeStageReminders.mockReset();
  enquiryFindMany.mockReset();
  enquiryFindMany.mockResolvedValue([]);
  enquiryUpdate.mockReset();
});

describe("applyStageTransition", () => {
  it("records the move as a stage_change, whichever screen it came from", async () => {
    await applyStageTransition({ ...base, from: "new_lead", to: "rnr" });
    expect(activityCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ actionType: "stage_change", metadata: { from: "new_lead", to: "rnr" } }),
      }),
    );
  });

  it("raises the RNR follow-up calls for the lead's owner", async () => {
    // The bug this file exists for: moved from the drawer, these were never
    // created, so four of the manager's RNR leads had no follow-ups at all.
    await applyStageTransition({ ...base, from: "new_lead", to: "rnr" });
    expect(createFollowUpTasks).toHaveBeenCalledWith("e1", "owner-sub");
  });

  it("falls back to whoever moved it when the lead has no owner", async () => {
    await applyStageTransition({ ...base, assignedToSub: null, from: "new_lead", to: "rnr" });
    expect(createFollowUpTasks).toHaveBeenCalledWith("e1", "actor-sub");
  });

  it("opens a doctor review on the way into consultation", async () => {
    await applyStageTransition({ ...base, from: "qualified", to: "doctor_consultation" });
    expect(createDoctorReviewTask).toHaveBeenCalledWith("e1", "Nandita Madhav", "actor-sub");
  });

  it("opens the payment chase on the way in", async () => {
    await applyStageTransition({ ...base, from: "qualified", to: "payment_received" });
    expect(createPaymentPendingTask).toHaveBeenCalledWith("e1", "Nandita Madhav", "owner-sub", "actor-sub");
  });

  it("clears the reminders the lead has outgrown, against where it now is", async () => {
    // The destination, not the stage it just left. Rohini Ravi's lead was
    // moved out of Payment Pending from the drawer before that route raised
    // transitions at all, so the chase survived; keyed on the move's origin
    // it was stranded for good, because the lead was already two stages past
    // payment and could never leave it again.
    await applyStageTransition({ ...base, from: "booking_confirmed", to: "converted" });
    expect(closeStageReminders).toHaveBeenCalledWith("e1", "converted");
  });

  it("runs the sweep on the way into a stage too, so it is told what to keep", async () => {
    // Not skipped on entry: the sweep decides what is stale from the
    // destination, so arriving in Payment Pending is also what clears a
    // leftover RNR cadence.
    await applyStageTransition({ ...base, from: "doctor_consultation", to: "payment_received" });
    expect(closeStageReminders).toHaveBeenCalledWith("e1", "payment_received");
  });

  it("counts a referral redemption once, when the lead is first booked", async () => {
    await applyStageTransition({ ...base, from: "payment_received", to: "booking_confirmed", referralCodeId: "r1" });
    expect(referralUpdate).toHaveBeenCalledWith({ where: { id: "r1" }, data: { redemptionCount: { increment: 1 } } });

    referralUpdate.mockReset();
    await applyStageTransition({ ...base, from: "payment_received", to: "booking_confirmed" });
    expect(referralUpdate).not.toHaveBeenCalled();
  });

  it("does nothing at all when the stage has not actually changed", async () => {
    await applyStageTransition({ ...base, from: "rnr", to: "rnr" });
    expect(activityCreate).not.toHaveBeenCalled();
    expect(createFollowUpTasks).not.toHaveBeenCalled();
  });
});

/**
 * Linked leads are one person reached on two numbers. Leaving one behind in
 * Qualified while the other is booked is not a smaller version of the move —
 * it is the pipeline disagreeing with itself about one guest.
 */
describe("linked leads move together", () => {
  const sibling = {
    id: "e2",
    guestId: "g2",
    stage: "qualified",
    assignedToSub: "other-sub",
    referralCodeId: null,
    guest: { fullName: "Same Person" },
  };

  it("does not go looking for siblings when the lead is not linked", async () => {
    await applyStageTransition({ ...base, from: "qualified", to: "rnr" });
    expect(enquiryFindMany).not.toHaveBeenCalled();
  });

  it("moves every linked lead to the same stage", async () => {
    enquiryFindMany.mockResolvedValue([sibling]);
    await applyStageTransition({ ...base, from: "qualified", to: "rnr", linkGroupId: "grp" });

    expect(enquiryUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "e2" }, data: expect.objectContaining({ stage: "rnr" }) }),
    );
  });

  it("gives the sibling its own history and its own tasks", async () => {
    // Not a quiet column write: a lead moved into RNR without its follow-up
    // calls is the exact bug this file exists to have fixed.
    enquiryFindMany.mockResolvedValue([sibling]);
    await applyStageTransition({ ...base, from: "qualified", to: "rnr", linkGroupId: "grp" });

    expect(activityCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          enquiryId: "e2",
          actionType: "stage_change",
          metadata: { from: "qualified", to: "rnr" },
        }),
      }),
    );
    // Raised for the SIBLING's own owner, not the lead that was dragged.
    expect(createFollowUpTasks).toHaveBeenCalledWith("e2", "other-sub");
  });

  it("asks only for siblings that are not already there", async () => {
    await applyStageTransition({ ...base, from: "qualified", to: "rnr", linkGroupId: "grp" });
    expect(enquiryFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          linkGroupId: "grp",
          id: { not: "e1" },
          deletedAt: null,
          stage: { not: "rnr" },
        }),
      }),
    );
  });

  it("cannot ping-pong around a group", async () => {
    // The sibling goes through the non-propagating path, so exactly one
    // round of updates happens however many leads are linked.
    enquiryFindMany.mockResolvedValue([sibling, { ...sibling, id: "e3", guestId: "g3" }]);
    await applyStageTransition({ ...base, from: "qualified", to: "rnr", linkGroupId: "grp" });
    expect(enquiryFindMany).toHaveBeenCalledTimes(1);
    expect(enquiryUpdate).toHaveBeenCalledTimes(2);
  });

  it("does nothing at all when the stage has not changed", async () => {
    await applyStageTransition({ ...base, from: "rnr", to: "rnr", linkGroupId: "grp" });
    expect(enquiryFindMany).not.toHaveBeenCalled();
    expect(enquiryUpdate).not.toHaveBeenCalled();
  });
});
