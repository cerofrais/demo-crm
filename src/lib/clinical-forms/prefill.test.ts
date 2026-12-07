import { describe, it, expect } from "vitest";
import { CLINICAL_FORMS, clinicalFormDefinition } from "./definitions";
import { parseAnswers } from "./answers";
import {
  isRecordedBirthDate,
  otherPeopleOnCard,
  pickOwnRecord,
  pickStay,
  prefillValues,
  prefilledAnswers,
  stayForDate,
  type PrefillStay,
} from "./prefill";

const record = (subjectName: string | null, id: string) => ({ id, subjectName });

describe("pickOwnRecord", () => {
  it("skips a newer record about a relative on the same card", () => {
    const records = [record("Akki Siddi", "daughter"), record("Nikki Siddi", "own")];
    expect(pickOwnRecord("Nikki Siddi", records)?.id).toBe("own");
  });

  it("uses nothing when every record is about somebody else", () => {
    expect(pickOwnRecord("Nikki Siddi", [record("Akki Siddi", "x")])).toBeNull();
  });

  it("treats a record with no subject as the guest's own", () => {
    expect(pickOwnRecord("Nikki", [record(null, "hand")])?.id).toBe("hand");
  });

  it("accepts the same person spelt shorter", () => {
    expect(pickOwnRecord("Swap Duddupudi", [record("Swapna D", "x")])?.id).toBe("x");
  });

  it("never matches on a subject with no readable name", () => {
    expect(pickOwnRecord("Nikki", [record("12345", "x")])).toBeNull();
  });

  it("with a card named by phone number, refuses to choose between two people", () => {
    expect(pickOwnRecord("+919000000000", [record("Asha", "a"), record("Ravi", "b")])).toBeNull();
    expect(pickOwnRecord("+919000000000", [record("Asha", "a"), record("Asha K", "b")])?.id).toBe("a");
  });
});

describe("otherPeopleOnCard", () => {
  it("names each other person once", () => {
    expect(
      otherPeopleOnCard("Nikki Siddi", [
        record("Akki Siddi", "1"),
        record("akki siddi", "2"),
        record("Nikki", "3"),
        record(null, "4"),
      ]),
    ).toEqual(["Akki Siddi"]);
  });
});

const now = new Date("2026-03-10T06:00:00Z");
const stay = (id: string, checkIn: string, checkOut: string, status: PrefillStay["status"] = "booked"): PrefillStay => ({
  id,
  roomCode: "101",
  status,
  checkIn: new Date(`${checkIn}T08:30:00Z`),
  checkOut: new Date(`${checkOut}T05:30:00Z`),
});

describe("pickStay", () => {
  it("prefers the stay the guest is checked into", () => {
    const stays = [stay("later", "2026-03-12", "2026-03-15"), stay("in", "2026-03-08", "2026-03-14", "checked_in")];
    expect(pickStay(stays, now)?.id).toBe("in");
  });

  it("else the most recent one, ignoring cancelled and far-off bookings", () => {
    const stays = [
      stay("old", "2025-01-01", "2025-01-05", "checked_out"),
      stay("recent", "2026-02-01", "2026-02-05", "checked_out"),
      stay("cancelled", "2026-03-09", "2026-03-12", "cancelled"),
      stay("far", "2026-06-01", "2026-06-05"),
    ];
    expect(pickStay(stays, now)?.id).toBe("recent");
  });

  it("else a booking starting within the week, the soonest first", () => {
    const stays = [stay("b", "2026-03-15", "2026-03-18"), stay("a", "2026-03-12", "2026-03-14")];
    expect(pickStay(stays, now)?.id).toBe("a");
    expect(pickStay([stay("far", "2026-06-01", "2026-06-05")], now)).toBeNull();
    expect(pickStay([], now)).toBeNull();
  });
});

describe("stayForDate", () => {
  const stays = [stay("a", "2026-02-01", "2026-02-05"), stay("x", "2026-03-01", "2026-03-05", "cancelled")];
  it("links a stay only when the form was dated during it", () => {
    expect(stayForDate(stays, "2026-02-03")?.id).toBe("a");
    expect(stayForDate(stays, "2026-02-06")?.id).toBe("a");
    expect(stayForDate(stays, "2026-02-08")).toBeNull();
    expect(stayForDate(stays, "2026-03-02")).toBeNull();
  });
});

describe("prefillValues", () => {
  const guest = {
    fullName: "Asha Rao",
    dateOfBirth: new Date("1980-05-17T00:00:00.000Z"),
    gender: "female",
    phone: null,
    email: "asha@example.com",
  };
  const base = { record: null, recordPhone: null, recordName: null, fatherSpouseName: null, stay: null, now };

  it("reads guest, record and stay", () => {
    const values = prefillValues({
      ...base,
      guest,
      record: { occupation: "Teacher", healthIssues: "Knee pain\nBack pain", medications: "  " },
      recordPhone: "+919000000000",
      stay: stay("s", "2026-03-08", "2026-03-14"),
    });
    expect(values).toMatchObject({
      fullName: "Asha Rao",
      dateOfBirth: "1980-05-17",
      gender: "Female",
      phone: "+919000000000",
      occupation: "Teacher",
      admissionDate: "2026-03-08",
      dischargeDate: "2026-03-14",
      roomNumber: "101",
      stayNights: "6",
      today: "2026-03-10",
    });
    expect(values).not.toHaveProperty("medications");
  });

  it("does not print a birthday that was only ever an age", () => {
    const estimated = new Date("1980-05-17T11:42:09.113Z");
    expect(isRecordedBirthDate(estimated)).toBe(false);
    const values = prefillValues({ ...base, guest: { ...guest, dateOfBirth: estimated } });
    expect(values).not.toHaveProperty("dateOfBirth");
    expect(values.age).toBeDefined();
  });

  it("reads a date stored as IST midnight as the day it was meant", () => {
    const values = prefillValues({ ...base, guest: { ...guest, dateOfBirth: new Date("1980-05-16T18:30:00.000Z") } });
    expect(values.dateOfBirth).toBe("1980-05-17");
  });
});

describe("prefilledAnswers", () => {
  it("always produces a draft that passes validation, for every form", () => {
    const long = "line one\nline two ".repeat(2000);
    const values = {
      fullName: long,
      address: long,
      healthIssues: long,
      dateOfBirth: "not a date",
      today: "2026-03-10",
      admissionDate: "2026-03-08",
    };
    for (const def of CLINICAL_FORMS) {
      const parsed = parseAnswers(def, prefilledAnswers(def, values));
      expect(parsed.ok ? "" : parsed.message, def.type).toBe("");
    }
  });

  it("fills only fields that ask for it and leaves lists empty", () => {
    const answers = prefilledAnswers(clinicalFormDefinition("therapy_chart")!, {
      fullName: "Asha Rao",
      today: "2026-03-10",
    });
    expect(answers).toEqual({ guestName: "Asha Rao" });
  });
});
