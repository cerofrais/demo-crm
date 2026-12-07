import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EnquiryStage } from "@prisma/client";
import type { AppRole } from "./rbac";

interface TaskCreate {
  data: {
    enquiryId: string;
    title: string;
    kind: string;
    dueAt: Date;
    assignedToSub: string | null;
    createdBy: string;
  };
}

let openTask: { id: string } | null = null;
const findFirst = vi.fn(async (_args: unknown) => openTask);
const create = vi.fn(async (args: TaskCreate) => ({ id: `t-${args.data.title}` }));
const updateMany = vi.fn(async (_args: { where: { kind?: unknown } }) => ({ count: 1 }));
vi.mock("./prisma", () => ({
  prisma: {
    task: {
      findFirst: (args: unknown) => findFirst(args),
      create: (args: TaskCreate) => create(args),
      updateMany: (args: { where: { kind?: unknown } }) => updateMany(args),
    },
  },
}));

const {
  raiseRemarkTaskForOwner,
  reassignTasksForEnquiry,
  remarkTaskTitle,
  REMARK_TASK_AUTHOR_ROLES,
  REMARK_TASK_DUE_HOURS,
  shouldRaiseRemarkTask,
} = await import("./tasks");

const OWNER = "owner-sub";
const lead = (over: Partial<{ stage: EnquiryStage; assignedToSub: string | null; deletedAt: Date | null }> = {}) => ({
  id: "e1",
  stage: "qualified" as EnquiryStage,
  assignedToSub: OWNER,
  deletedAt: null,
  ...over,
});
const author = (roles: AppRole[], sub = "admin-sub") => ({ sub, name: "Harsha", roles });

beforeEach(() => {
  openTask = null;
  findFirst.mockClear();
  create.mockClear();
  updateMany.mockClear();
});

/**
 * A remark on somebody else's lead used to be write-and-hope: it landed on
 * the timeline, and the owner found it the next time they happened to open
 * the lead — which for a lead they weren't about to touch could be never.
 */
describe("shouldRaiseRemarkTask — whose remark becomes somebody's job", () => {
  it("raises one for Admin, Manager, Doctor and Doctor Admin", () => {
    for (const role of ["ADMIN", "MANAGER", "DOCTOR", "DOCTORADMIN"] as AppRole[]) {
      expect(shouldRaiseRemarkTask(lead(), author([role])), role).toBe(true);
    }
  });

  it("raises nothing for a peer", () => {
    // Sales and Reception work their own leads, so nearly every remark they
    // write is their own working record. Turning those into assigned work
    // would bury the ones that are actually instructions.
    for (const role of ["SALES", "RECEPTION", "STAFF", "VIEWER"] as AppRole[]) {
      expect(shouldRaiseRemarkTask(lead(), author([role])), role).toBe(false);
    }
  });

  it("holds the role list and the Doctor Admin decision in one place", () => {
    expect([...REMARK_TASK_AUTHOR_ROLES].sort()).toEqual([
      "ADMIN",
      "DOCTOR",
      "DOCTORADMIN",
      "MANAGER",
    ]);
  });

  it("does not task a manager with reading their own remark", () => {
    expect(shouldRaiseRemarkTask(lead(), author(["MANAGER"], OWNER))).toBe(false);
  });

  it("raises nothing on an unassigned lead — there is no queue to put it in", () => {
    expect(shouldRaiseRemarkTask(lead({ assignedToSub: null }), author(["ADMIN"]))).toBe(false);
  });

  it("raises nothing on a Lost lead or a non-lead", () => {
    // Entering Lost DELETES the lead's tasks, and POST /enquiries/:id/tasks
    // refuses to add one to either — a task raised here would contradict both.
    for (const stage of ["lost", "non_leads"] as EnquiryStage[]) {
      expect(shouldRaiseRemarkTask(lead({ stage }), author(["ADMIN"])), stage).toBe(false);
    }
  });

  it("raises nothing on a soft-deleted lead", () => {
    expect(shouldRaiseRemarkTask(lead({ deletedAt: new Date() }), author(["ADMIN"]))).toBe(false);
  });

  it("still raises one on a post-booking lead", () => {
    // The owner changes at Booking Confirmed, not the fact that somebody has
    // to read what the doctor wrote.
    for (const stage of ["booking_confirmed", "converted", "doctor_consultation"] as EnquiryStage[]) {
      expect(shouldRaiseRemarkTask(lead({ stage }), author(["DOCTOR"])), stage).toBe(true);
    }
  });
});

describe("raiseRemarkTaskForOwner", () => {
  it("puts the task in the OWNER's queue, not the author's", () => {
    // The same rule POST /enquiries/:id/tasks already applies: a task
    // somebody adds on your lead is assigned to YOU. Who asked for it stays
    // recorded in createdBy, and the Tasks card shows it.
    return raiseRemarkTaskForOwner({
      enquiry: lead(),
      author: author(["ADMIN"]),
      kind: "remark",
    }).then((out) => {
      expect(out.notify).toBe(true);
      expect(out.taskId).toBeTruthy();
      const { data } = create.mock.calls[0][0];
      expect(data.assignedToSub).toBe(OWNER);
      expect(data.createdBy).toBe("admin-sub");
      expect(data.kind).toBe("remark_followup");
    });
  });

  it("names the author and the kind in the title", () => {
    expect(remarkTaskTitle("remark", "Harsha")).toBe("Read the new remark from Harsha");
    expect(remarkTaskTitle("comment", "Harsha")).toBe("Read the new comment from Harsha");
    // A session with no display name should still produce a readable task.
    expect(remarkTaskTitle("remark", "")).toBe("Read the new remark from a colleague");
  });

  it("is due within the working day, like the first RNR call", async () => {
    const before = Date.now();
    await raiseRemarkTaskForOwner({ enquiry: lead(), author: author(["ADMIN"]), kind: "remark" });
    const due = create.mock.calls[0][0].data.dueAt.getTime();
    expect(due).toBeGreaterThanOrEqual(before + REMARK_TASK_DUE_HOURS * 3600_000);
    expect(due).toBeLessThan(before + (REMARK_TASK_DUE_HOURS + 1) * 3600_000);
  });

  it("keeps ONE open task per lead, however many remarks arrive", async () => {
    // A run of remarks during a handover is a conversation, not five jobs.
    // The Tasks card renders the lead's LATEST remark under the title, so the
    // standing task keeps pointing at whatever was written last.
    openTask = { id: "already-open" };
    const out = await raiseRemarkTaskForOwner({
      enquiry: lead(),
      author: author(["ADMIN"]),
      kind: "comment",
    });
    expect(create).not.toHaveBeenCalled();
    expect(out.taskId).toBe("already-open");
    // Still worth a notification: the second remark is new information.
    expect(out.notify).toBe(true);
  });

  it("does not even look for a task when none is warranted", async () => {
    const out = await raiseRemarkTaskForOwner({
      enquiry: lead({ assignedToSub: null }),
      author: author(["ADMIN"]),
      kind: "remark",
    });
    expect(out).toEqual({ taskId: null, notify: false });
    expect(findFirst).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});

describe("reassigning the lead", () => {
  it("takes the remark task with it", async () => {
    // It is the OWNER's job to read what was written on their lead, so the
    // task belongs to whoever owns it now — the same reason the follow-ups
    // travel. Doctor reviews and Lost/Dead approvals still don't: those
    // belong to a process, not to the working rep.
    await reassignTasksForEnquiry("e1", "new-owner");
    expect(updateMany.mock.calls[0][0].where.kind).toEqual({
      in: ["follow_up", "remark_followup"],
    });
  });
});
