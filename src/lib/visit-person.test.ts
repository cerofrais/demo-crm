import { describe, expect, it } from "vitest";
import { genderFromTitle, visitPerson } from "./visit-person";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const row = (over: Partial<Parameters<typeof visitPerson>[0]> = {}) => ({
  guestName: "Mrs. Asha Rao",
  age: 50,
  ageCorrected: false,
  arrivalDate: day("2026-03-10"),
  ...over,
});
const card = (over: Partial<NonNullable<Parameters<typeof visitPerson>[1]>> = {}) => ({
  fullName: "Asha Rao",
  gender: "female",
  dateOfBirth: day("1980-03-11"),
  ...over,
});

describe("genderFromTitle", () => {
  it.each(["Mr. Ravi", "MR RAVI KUMAR", "Mr.Ravi", "Master Ravi", "Dr. Mr. Ravi"])("%s is male", (name) => {
    expect(genderFromTitle(name)).toBe("male");
  });

  it.each(["Mrs. Asha", "MS ASHA", "Ms.Asha", "Miss Asha", "  mrs asha"])("%s is female", (name) => {
    expect(genderFromTitle(name)).toBe("female");
  });

  it.each(["Dr. Asha Rao", "Asha Rao", "Mridula Rao", "Msimang", "M.S. Rao", "Asha Mr"])("%s says nothing", (name) => {
    expect(genderFromTitle(name)).toBeNull();
  });
});

describe("visitPerson", () => {
  it("counts the age at the arrival from the card's date of birth", () => {
    expect(visitPerson(row(), card())).toEqual({ gender: "female", age: 45, ageFromBirth: true });
    expect(visitPerson(row({ arrivalDate: day("2026-03-11") }), card()).age).toBe(46);
  });

  it("counts it as of today when the list has no arrival date", () => {
    expect(visitPerson(row({ arrivalDate: null }), card(), day("2030-06-01")).age).toBe(50);
    expect(visitPerson(row({ arrivalDate: null }), card(), day("2031-06-01")).age).toBe(51);
  });

  it("keeps the listed age without a card or a date of birth", () => {
    expect(visitPerson(row(), null)).toEqual({ gender: "female", age: 50, ageFromBirth: false });
    expect(visitPerson(row(), card({ dateOfBirth: null })).age).toBe(50);
  });

  it("ignores a date of birth no guest could have", () => {
    expect(visitPerson(row(), card({ dateOfBirth: day("2025-11-01") }))).toMatchObject({ age: 50, ageFromBirth: false });
  });

  it("keeps an age somebody typed in the CRM", () => {
    expect(visitPerson(row({ age: 47, ageCorrected: true }), card())).toMatchObject({ age: 47, ageFromBirth: false });
  });

  it("does not borrow from a card shared with somebody else", () => {
    const husband = card({ fullName: "Venkat Rao", gender: "male", dateOfBirth: day("1975-01-01") });
    expect(visitPerson(row(), husband)).toEqual({ gender: "female", age: 50, ageFromBirth: false });
    expect(visitPerson(row({ guestName: "Asha Rao" }), husband).gender).toBeNull();
  });

  it("goes by the title when the card of that name says otherwise", () => {
    expect(visitPerson(row(), card({ gender: "male" }))).toEqual({ gender: "female", age: 50, ageFromBirth: false });
  });

  it("takes the card's gender for a name with no title", () => {
    expect(visitPerson(row({ guestName: "Asha Rao" }), card({ gender: "F" })).gender).toBe("female");
    expect(visitPerson(row({ guestName: "Asha Rao" }), null).gender).toBeNull();
  });

  const stated = (over = {}) => card({ dateOfBirth: null, formAge: 33, formAgeOn: day("2026-03-01"), ...over });

  it("shows the age stated on the form when there is nothing better", () => {
    expect(visitPerson(row({ age: null }), stated())).toEqual({ gender: "female", age: 33, ageFromBirth: false, ageFromForm: true });
  });

  it("moves a stated age by the whole years to the arrival", () => {
    expect(visitPerson(row({ age: null, arrivalDate: day("2028-04-01") }), stated()).age).toBe(35);
    expect(visitPerson(row({ age: null, arrivalDate: day("2024-02-01") }), stated()).age).toBe(31);
    expect(visitPerson(row({ age: null, arrivalDate: day("2026-12-31") }), stated()).age).toBe(33);
  });

  it("prefers a date of birth, then the list's age, to the form's", () => {
    expect(visitPerson(row({ age: null }), stated({ dateOfBirth: day("1980-03-11") }))).toMatchObject({ age: 45, ageFromBirth: true });
    expect(visitPerson(row(), stated())).toMatchObject({ age: 50, ageFromBirth: false });
  });

  it("does not give one person the age another stated on a shared card", () => {
    expect(visitPerson(row({ age: null }), stated({ fullName: "Venkat Rao", gender: "male" })).age).toBeNull();
  });
});
