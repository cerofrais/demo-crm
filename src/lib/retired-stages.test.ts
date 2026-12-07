import { describe, expect, it } from "vitest";
import { STAGES, STAGE_IDS, STAGE_MAP, stageLabel } from "./kanban";
import { moveStageSchema } from "./validation";

/**
 * `contacted` was retired from the board.
 *
 * It stays in the Postgres enum because ~1,470 activity rows record moves
 * into and out of it, and rewriting a lead's own timeline to hide a stage it
 * genuinely passed through would be a lie about what happened. So the split
 * pinned here: readable in history, impossible to enter.
 */
describe("the retired Contacted stage", () => {
  it("is not a column", () => {
    expect(STAGE_IDS).not.toContain("contacted");
    expect(STAGES.some((s) => s.id === "contacted")).toBe(false);
    expect(STAGE_MAP.contacted).toBeUndefined();
  });

  it("still reads properly wherever history shows it", () => {
    // The timeline, the activity log, the Cresent report and the leads table
    // all render a lead's stage through this. Without the retired label they
    // would print the raw enum value at a guest-facing report.
    expect(stageLabel("contacted")).toBe("Contacted");
  });

  it("cannot be moved into, because the move schema is built from the columns", () => {
    expect(moveStageSchema.safeParse({ stage: "contacted" }).success).toBe(false);
    expect(moveStageSchema.safeParse({ stage: "qualified" }).success).toBe(true);
  });

  it("leaves every live column reachable", () => {
    for (const id of STAGE_IDS) {
      expect(moveStageSchema.safeParse({ stage: id }).success, id).toBe(true);
    }
  });
});
