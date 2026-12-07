import { describe, expect, it } from "vitest";
import {
  ALWAYS_VISIBLE_ROLE,
  canSeeStage,
  defaultStageVisibility,
  defaultViewers,
  viewersFor,
  visibleStageIds,
  type StageVisibility,
} from "./stage-visibility";
import { STAGE_IDS } from "./kanban";
import { canViewLeadStage } from "./rbac";

describe("the defaults a column starts from", () => {
  it("are exactly what the code rules already say", () => {
    // Derived, never written out a second time — a stage added to the
    // pipeline arrives governed by the rules it was written with.
    for (const stage of STAGE_IDS) {
      for (const role of defaultViewers(stage)) {
        expect(canViewLeadStage([role], stage), `${role}/${stage}`).toBe(true);
      }
    }
  });

  it("cover every stage in the pipeline", () => {
    expect(Object.keys(defaultStageVisibility()).sort()).toEqual([...STAGE_IDS].sort());
  });

  it("keep the rules that were hard-coded before this existed", () => {
    expect(defaultViewers("staff")).toEqual(["ADMIN", "VIEWER"]); // the admin parking lane
    expect(defaultViewers("doctor_consultation")).toContain("DOCTOR");
    expect(defaultViewers("non_leads")).not.toContain("DOCTOR"); // what prompted this
    expect(defaultViewers("converted")).not.toContain("SALES"); // handed off at booking
  });
});

describe("canSeeStage", () => {
  const rules: StageVisibility = { non_leads: ["MANAGER", "DOCTOR"], lost: [] };

  it("uses a configured row in place of the default", () => {
    expect(canSeeStage(rules, ["DOCTOR"], "non_leads")).toBe(true);
    // SALES sees Non-Leads by default, and this row takes it away.
    expect(canSeeStage(rules, ["SALES"], "non_leads")).toBe(false);
  });

  it("falls back to the default for a stage nobody configured", () => {
    expect(canSeeStage(rules, ["SALES"], "new_lead")).toBe(true);
    expect(canSeeStage(rules, ["DOCTOR"], "new_lead")).toBe(false);
  });

  it("treats an empty row as 'nobody but an admin'", () => {
    // Distinct from a MISSING row, which means "use the default".
    expect(canSeeStage(rules, ["MANAGER"], "lost")).toBe(false);
    expect(canSeeStage(rules, ["ADMIN"], "lost")).toBe(true);
  });

  it("never locks an admin out, however the row is set", () => {
    // An admin who unticked their own box would lose the board, including
    // the context for putting it back.
    for (const stage of STAGE_IDS) {
      expect(canSeeStage({ [stage]: [] }, [ALWAYS_VISIBLE_ROLE], stage)).toBe(true);
      expect(viewersFor({ [stage]: [] }, stage)).toContain(ALWAYS_VISIBLE_ROLE);
    }
  });

  it("lets any one of several roles grant sight", () => {
    expect(canSeeStage(rules, ["SALES", "MANAGER"], "non_leads")).toBe(true);
  });

  it("refuses a stage that is not in the pipeline", () => {
    expect(canSeeStage(rules, ["MANAGER"], "not_a_stage")).toBe(false);
  });
});

describe("visibleStageIds", () => {
  it("keeps pipeline order so the board does not reshuffle", () => {
    const ids = visibleStageIds({}, ["MANAGER"]);
    expect(ids).toEqual(STAGE_IDS.filter((s) => ids.includes(s)));
  });

  it("gives an admin the whole pipeline", () => {
    expect(visibleStageIds({}, ["ADMIN"])).toEqual([...STAGE_IDS]);
  });

  it("gives the doctor only their own column until that is changed", () => {
    expect(visibleStageIds({}, ["DOCTOR"])).toEqual(["doctor_consultation"]);
    expect(visibleStageIds({ non_leads: ["DOCTOR"] }, ["DOCTOR"])).toEqual([
      "doctor_consultation",
      "non_leads",
    ]);
  });
});
