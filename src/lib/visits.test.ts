import { describe, it, expect } from "vitest";
import type { VisitRecord } from "@prisma/client";
import { toVisitDTO, visitWhere } from "./visits";

const row = {
  id: "v", guestId: null, guestName: "A", phone: null, email: null, nationality: null,
  arrivalDate: new Date("2026-03-05T00:00:00Z"), departureDate: null, nights: 2, dayVisit: false, didNotArrive: false,
  occupancy: null, paymentType: "paid", age: 40, ageCorrected: false, issues: [], details: { Comments: "private remark" }, staySheetRow: 7, paidSheetRow: null,
} as unknown as VisitRecord;

describe("toVisitDTO", () => {
  it("leaves the sheet's free-text remarks out unless they may be seen", () => {
    expect(toVisitDTO(row, false).details).toBeNull();
    expect(JSON.stringify(toVisitDTO(row, false))).not.toContain("private remark");
    expect(toVisitDTO(row, true).details).toEqual({ Comments: "private remark" });
    expect(toVisitDTO(row, true)).toMatchObject({ arrivalDate: "2026-03-05", sheetRows: "STAY row 7" });
  });
});

describe("visitWhere", () => {
  it("covers a whole month and ignores a malformed one", () => {
    expect(visitWhere({ month: "2026-12" }).arrivalDate).toEqual({ gte: new Date("2026-12-01T00:00:00Z"), lt: new Date("2027-01-01T00:00:00Z") });
    expect(visitWhere({ month: "2026-13" }).arrivalDate).toBeUndefined();
  });
  it("ignores an unknown payment filter", () => {
    expect(visitWhere({ payment: "free" }).paymentType).toBeUndefined();
  });
});
