/**
 * Who may erase a task.
 *
 * Erasing is not cancelling. A cancelled task stays in the completed list,
 * where it reads as a decision somebody made; an erased one leaves only the
 * `task_deleted` row on the lead's timeline. That makes it the honest outcome
 * for something that was never a real item of work, and the wrong outcome for
 * work that was.
 *
 * Two rules, in order:
 *
 *  - An Admin (leads.delete) may erase any task, including a doctor review
 *    raised in error — the case the route was written for.
 *  - Anyone may erase a task THEY created, while it is still open, if it is a
 *    task they actually authored.
 */
import { can, type AppRole } from "./rbac";
import type { TaskKind, TaskStatus } from "@prisma/client";

/**
 * The kinds a creator may erase: the ones a person wrote.
 *
 * The three omissions are the point of this list. `createdBy` on a system
 * task is not an author — it is whoever happened to trip the trigger:
 *
 *  - doctor_review is created by the rep who moved the lead into Doctor
 *    Consultation. They must not be able to erase the clinical gate they
 *    opened; PATCH already refuses to let anyone but an Admin even tick one
 *    off, and this would have been a way straight around that.
 *  - payment_pending is created by whoever moved the lead into Payment
 *    Received. The chase exists so a lead waiting on money is visible every
 *    morning, and it closes itself when the lead moves on.
 *  - deletion_approval is the audit record of a Lost/Dead request, and the
 *    decision route keeps the decided one deliberately. Withdrawing a request
 *    is a denial, which leaves a trail — not a delete, which does not.
 *
 * remark_followup IS included: its creator is the person who wrote the remark
 * that raised it, so erasing it is them withdrawing their own nudge. The
 * remark itself stays on the lead either way.
 */
export const CREATOR_DELETABLE_KINDS: TaskKind[] = ["follow_up", "remark_followup"];

export type TaskDeleteRefusal = "not-yours" | "system-task" | "already-closed";

export const TASK_DELETE_MESSAGE: Record<TaskDeleteRefusal, string> = {
  "not-yours": "You can only delete a task you created. Mark it done instead.",
  "system-task":
    "This task was raised by the system, not by you — only an admin can delete it.",
  "already-closed":
    "This task is already closed, and the record of it belongs to the lead. Only an admin can delete it.",
};

/** Why this person cannot erase this task, or null if they can. */
export function taskDeleteRefusal(
  task: { kind: TaskKind | string; status: TaskStatus | string; createdBy: string },
  actor: { sub: string; roles: AppRole[] },
): TaskDeleteRefusal | null {
  if (can(actor.roles, "leads.delete")) return null;
  if (task.createdBy !== actor.sub) return "not-yours";
  if (!CREATOR_DELETABLE_KINDS.includes(task.kind as TaskKind)) return "system-task";
  if (task.status !== "open") return "already-closed";
  return null;
}

/**
 * Whether this person may erase this task.
 *
 * Shared by the DELETE route and the list it is called from, so the trash
 * icon can never appear on a task the route would refuse — and never be
 * missing from one it would allow.
 */
export function canDeleteTask(
  task: { kind: TaskKind | string; status: TaskStatus | string; createdBy: string },
  actor: { sub: string; roles: AppRole[] },
): boolean {
  return taskDeleteRefusal(task, actor) === null;
}
