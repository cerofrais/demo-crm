import { describe, it, expect } from "vitest";
import {
  dateReadings, resolveDates, normalizeSheetPhone, normalizeOccupancy, paymentFrom,
  nameKey, draftsFromRows, mergeTabs, type SheetRow,
} from "./guest-list-sheet";

const dates = (...rows: [string, string, string][]) => resolveDates(rows.map(([arrival, departure, nights]) => ({ arrival, departure, nights })));

describe("dateReadings", () => {
  it("offers both orders when both are real dates", () => {
    expect(dateReadings("10/04/25")).toHaveLength(2);
    expect(dateReadings("13/04/25")).toHaveLength(1);
    expect(dateReadings("12/15/24")).toHaveLength(1);
  });
  it("rejects nonsense and a mistyped year", () => {
    for (const bad of ["", "DAY TOUR", "31/02/25", "27/04/05"]) expect(dateReadings(bad)).toEqual([]);
  });
});

describe("resolveDates", () => {
  it("reads early month/day rows as typed", () => {
    expect(dates(["12/5/24", "12/7/24", "2"])[0]).toMatchObject({ arrivalDate: "2024-12-05", departureDate: "2024-12-07", issues: [] });
  });

  // The sheet shows 10/04/25 but stored it as 4 October; the rows around it are April.
  it("reads an ambiguous date with its neighbours", () => {
    const r = dates(["09/04/25", "10/04/25", "1"], ["10/04/25", "11/04/25", "1"], ["13/04/25", "15/04/25", "2"]);
    expect(r.map((x) => x.arrivalDate)).toEqual(["2025-04-09", "2025-04-10", "2025-04-13"]);
  });

  it("lets the nights column pick the order", () => {
    expect(dates(["11/04/25", "13/03/25", "3"])[0].issues.length).toBe(1); // cannot be reconciled
    expect(dates(["10/10/25", "12/10/25", "2"])[0]).toMatchObject({ arrivalDate: "2025-10-10", departureDate: "2025-10-12" });
  });

  it("handles a day tour and a mixed-order departure", () => {
    expect(dates(["31-05-26", "31-05-26", "DAY TOUR"])[0]).toMatchObject({ arrivalDate: "2026-05-31", departureDate: "2026-05-31" });
    expect(dates(["31-05-26", "02-06-26", "2"])[0]).toMatchObject({ departureDate: "2026-06-02", issues: [] });
  });

  it("keeps readable dates when only the nights count is off", () => {
    expect(dates(["28/04/25", "30/04/25", "1"])[0]).toMatchObject({ arrivalDate: "2025-04-28", departureDate: "2025-04-30" });
    expect(dates(["28/04/25", "30/04/25", "1"])[0].issues).toEqual(['nights column says "1" but the dates are 2 nights apart']);
  });

  it("repairs a mistyped arrival year from the departure and nights, and says so", () => {
    const r = dates(["26/11/25", "27/11/25", "1"], ["28/11/28", "29/11/25", "1"], ["30/11/25", "01/12/25", "1"]);
    expect(r[1]).toMatchObject({ arrivalDate: "2025-11-28", departureDate: "2025-11-29" });
    expect(r[1].issues[0]).toMatch(/looks mistyped/);
  });

  it("flags rather than guesses when nothing fits", () => {
    const r = dates(["28/11/26", "5/11/26", "7"])[0];
    expect(r.arrivalDate).toBe("2026-11-28");
    expect(r.departureDate).toBeNull();
    expect(r.issues[0]).toMatch(/dates do not match/);
  });
});

describe("field normalisers", () => {
  it("normalises phones and says which are incomplete", () => {
    expect(normalizeSheetPhone("98980 02300", "INDIAN").phone).toBe("+919898002300");
    expect(normalizeSheetPhone("16787781890", "US").phone).toBe("+16787781890");
    expect(normalizeSheetPhone("919849479994‬", null).phone).toBe("+919849479994");
    expect(normalizeSheetPhone("NOT GIVEN", "INDIAN")).toEqual({ phone: null, issue: null });
    expect(normalizeSheetPhone("984947999", "INDIAN").issue).toMatch(/not a complete number/);
  });
  it("folds the occupancy spellings", () => {
    for (const s of ["SINGLE OCC", "SINGEL OCC", "Single"]) expect(normalizeOccupancy(s)).toBe("single");
    for (const s of ["DOUBLE", "DOBLE OCC", "Double", "DOUBLE OCCUPANCY"]) expect(normalizeOccupancy(s)).toBe("double");
    expect(normalizeOccupancy("DAY TRIP")).toBe("day_tour");
    expect(normalizeOccupancy("10 PAX")).toBe("group");
  });
  it("reads payment, including a no-show", () => {
    expect(paymentFrom("paid").type).toBe("paid");
    expect(paymentFrom("GIFT VOUCHER").type).toBe("gift_voucher");
    expect(paymentFrom("DINT COME")).toMatchObject({ type: "unknown", didNotArrive: true });
  });
  it("compares names without titles", () => {
    expect(nameKey("MRS. Falguni  Mathur")).toBe("falguni mathur");
  });
});

describe("mergeTabs", () => {
  const row = (n: number, over: Partial<SheetRow>): SheetRow => ({
    row: n, arrival: "13/04/25", departure: "15/04/25", name: "MRS ASHA TEST", phone: "9800000001", email: "",
    nationality: "INDIAN", occupancy: "", nights: "2", payment: "PAID", age: "40", reference: "", comments: "",
    location: "", retarget: "", otherProperties: "", ...over,
  });

  it("makes one visit of a row on both tabs, filling gaps and noting disagreements", () => {
    const stay = draftsFromRows([row(4, { reference: "A friend" })], "stay");
    const paid = draftsFromRows([row(2, { name: "Asha Test", email: "asha@example.com", phone: "9800000002" })], "paid");
    const [v, ...rest] = mergeTabs(stay, paid);
    expect(rest).toEqual([]);
    expect(v).toMatchObject({ staySheetRow: 4, paidSheetRow: 2, email: "asha@example.com", phone: "+919800000001", age: 40 });
    expect(v.details).toEqual({ Reference: "A friend" });
    expect(v.issues).toContain("PAID STAY tab has phone +919800000002");
  });

  it("keeps a PAID-only row, and keys repeated rows apart", () => {
    const stay = draftsFromRows([row(4, {}), row(5, {})], "stay");
    const paid = draftsFromRows([row(9, { name: "MR SOMEONE ELSE", phone: "9800000009" })], "paid");
    const out = mergeTabs(stay, paid);
    expect(out).toHaveLength(3);
    expect(new Set(out.map((v) => v.sourceKey)).size).toBe(3);
    expect(out[2].issues).toContain("only on the PAID STAY tab");
  });

  it("skips the sheet's empty template rows", () => {
    expect(draftsFromRows([row(4, { name: "" })], "stay")).toEqual([]);
  });
});
