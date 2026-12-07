import { describe, expect, it } from "vitest";
import { canMutateLeads, canViewLeadStage, canWorkLeadStage, type AppRole } from "./rbac";

/**
 * Who may leave a remark or a comment on a lead.
 *
 * The route gates on being able to SEE the lead, not on being able to edit
 * it, because a note is commentary — it moves no stage, reassigns nobody and
 * changes no field. Pinned here because the two rules look interchangeable
 * and are not: swapping them back silently takes the remark box away from
 * Doctor Admin on every lead outside Doctor Consultation.
 */
const canNote = (roles: AppRole[], stage: string) =>
  canMutateLeads(roles) && canViewLeadStage(roles, stage);

const STAGES = ["new_lead", "qualified", "doctor_consultation", "payment_received", "converted"];

describe("Doctor Admin", () => {
  it("can note on every stage it can see", () => {
    // The ask: comment like Admin and Manager do.
    for (const s of STAGES) expect(canNote(["DOCTORADMIN"], s), s).toBe(true);
  });

  it("still cannot EDIT outside Doctor Consultation", () => {
    // The point of the role is unchanged — only the note gate moved.
    expect(canWorkLeadStage(["DOCTORADMIN"], "doctor_consultation")).toBe(true);
    for (const s of ["new_lead", "qualified", "converted"]) {
      expect(canWorkLeadStage(["DOCTORADMIN"], s), s).toBe(false);
    }
  });

  it("still cannot reach the admin-only Staff lane", () => {
    expect(canNote(["DOCTORADMIN"], "staff")).toBe(false);
  });
});

describe("nobody else gains anything", () => {
  it("leaves Admin and Manager exactly as they were", () => {
    for (const s of STAGES) {
      expect(canNote(["ADMIN"], s), s).toBe(true);
      expect(canNote(["MANAGER"], s), s).toBe(true);
    }
  });

  it("keeps Sales out of post-booking leads", () => {
    // Sales has no leads.viewAllStages, so viewing falls back to the same
    // rule as working — the looser note gate opens nothing new.
    expect(canNote(["SALES"], "qualified")).toBe(true);
    expect(canNote(["SALES"], "converted")).toBe(false);
    expect(canNote(["SALES"], "booking_confirmed")).toBe(false);
  });

  it("keeps Doctor to consultation leads", () => {
    expect(canNote(["DOCTOR"], "doctor_consultation")).toBe(true);
    expect(canNote(["DOCTOR"], "qualified")).toBe(false);
  });

  it("keeps the read-only roles out entirely", () => {
    // canMutateLeads refuses them before the stage is even considered.
    for (const s of STAGES) {
      expect(canNote(["VIEWER"], s), s).toBe(false);
      expect(canNote(["STAFF"], s), s).toBe(false);
    }
  });
});
