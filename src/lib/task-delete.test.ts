import { describe, expect, it } from "vitest";
import type { TaskKind, TaskStatus } from "@prisma/client";
import type { AppRole } from "./rbac";
import { canDeleteTask, CREATOR_DELETABLE_KINDS, taskDeleteRefusal } from "./task-delete";

const ME = "me-sub";
const SOMEONE = "other-sub";

const task = (
  over: Partial<{ kind: TaskKind; status: TaskStatus; createdBy: string }> = {},
) => ({ kind: "follow_up" as TaskKind, status: "open" as TaskStatus, createdBy: ME, ...over });
const actor = (roles: AppRole[], sub = ME) => ({ sub, roles });

const ALL_KINDS: TaskKind[] = [
  "follow_up",
  "doctor_review",
  "deletion_approval",
  "payment_pending",
  "remark_followup",
];

describe("an Admin", () => {
  it("can delete any task, whoever created it and whatever state it is in", () => {
    for (const kind of ALL_KINDS) {
      for (const status of ["open", "done", "cancelled"] as TaskStatus[]) {
        expect(
          canDeleteTask(task({ kind, status, createdBy: SOMEONE }), actor(["ADMIN"])),
          `${kind}/${status}`,
        ).toBe(true);
      }
    }
  });
});

/**
 * leads.delete is ADMIN-only. A Manager can tick any task off (leads.manage,
 * see the PATCH route) but erasing one is a different power, and it is not one
 * Manager holds — pinned here because the two read as interchangeable and are
 * not.
 */
describe("a Manager", () => {
  it("cannot delete somebody else's task", () => {
    expect(taskDeleteRefusal(task({ createdBy: SOMEONE }), actor(["MANAGER"]))).toBe("not-yours");
  });

  it("can delete a follow-up they created themselves", () => {
    expect(canDeleteTask(task(), actor(["MANAGER"]))).toBe(true);
  });
});

describe("anyone, on their own task", () => {
  it("can delete an open follow-up they typed", () => {
    for (const role of ["SALES", "RECEPTION", "DOCTOR", "MANAGER"] as AppRole[]) {
      expect(canDeleteTask(task(), actor([role])), role).toBe(true);
    }
  });

  it("can delete the remark task their own remark raised", () => {
    // Their nudge to withdraw. The remark itself stays on the lead.
    expect(canDeleteTask(task({ kind: "remark_followup" }), actor(["DOCTOR"]))).toBe(true);
  });

  it("cannot delete a task somebody else created", () => {
    expect(canDeleteTask(task({ createdBy: SOMEONE }), actor(["SALES"]))).toBe(false);
  });

  it("cannot delete a system task merely because createdBy says their name", () => {
    // createdBy on these is whoever tripped the trigger, not an author: the
    // rep who moved the lead into Doctor Consultation opened that review, and
    // must not have a way around the admin-only gate on resolving one.
    for (const kind of ["doctor_review", "payment_pending", "deletion_approval"] as TaskKind[]) {
      expect(taskDeleteRefusal(task({ kind }), actor(["SALES"])), kind).toBe("system-task");
    }
  });

  it("cannot delete one that is already closed", () => {
    // A done task is the record that the work happened. Erasing that is not
    // tidying up, and only an Admin can.
    for (const status of ["done", "cancelled"] as TaskStatus[]) {
      expect(taskDeleteRefusal(task({ status }), actor(["SALES"])), status).toBe("already-closed");
    }
  });

  it("checks ownership before kind, so the message names the real reason", () => {
    // Someone else's doctor review is refused as not-yours — telling a rep it
    // is a "system task" would imply their own would have been fine.
    expect(
      taskDeleteRefusal(task({ kind: "doctor_review", createdBy: SOMEONE }), actor(["SALES"])),
    ).toBe("not-yours");
  });
});

describe("the creator-deletable list", () => {
  it("is the kinds a person actually writes", () => {
    expect([...CREATOR_DELETABLE_KINDS].sort()).toEqual(["follow_up", "remark_followup"]);
  });
});
