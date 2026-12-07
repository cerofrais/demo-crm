/**
 * The starting values of a NEW clinical form, from what the CRM already holds.
 * Used once, when the form is created — never again, so a later change to the
 * guest record does not rewrite a signed document.
 *
 * Pure, so the rules about whose pre-arrival record may be used can be tested.
 */
import { ageFromDob } from "../age";
import type { HealthRecord } from "../health";
import { canonicalGender, samePerson } from "../shared-contact";
import { istDate, nightsBetween, addIstDays } from "../stay-billing";
import { ANSWER_LIMITS, isDateString } from "./answers";
import {
  answerFields,
  type ClinicalAnswers,
  type ClinicalFormDefinition,
  type PrefillKey,
} from "./definitions";

export type PrefillValues = Partial<Record<PrefillKey, string>>;

const hasLetters = (name: string) => /[a-z]/i.test(name);

/**
 * The newest pre-arrival record that is about THIS guest.
 *
 * One guest card can hold records for several people (a family shares a phone
 * number), so "the newest record" is often a relative's. Copying a relative's
 * health issues onto a guest's admission form is the harm this exists to
 * prevent, so a record naming anybody else is never used — better an empty box
 * the doctor fills than a confident wrong one.
 *
 * `records` must be newest first. A record with no subject is about the guest.
 */
export function pickOwnRecord<T extends { subjectName: string | null }>(
  guestName: string,
  records: readonly T[],
): T | null {
  if (!hasLetters(guestName)) {
    // The card is named by a phone number, so there is nothing to match on.
    // Safe only when every record that names someone names the same person.
    const named = records.map((r) => r.subjectName?.trim() ?? "").filter(Boolean);
    if (named.some((n) => !samePerson(named[0], n))) return null;
    return records[0] ?? null;
  }
  return (
    records.find((r) => {
      const subject = r.subjectName?.trim();
      if (!subject) return true;
      // samePerson calls an unreadable name a match ("nothing to compare"),
      // which is right for splitting cards and wrong here.
      return hasLetters(subject) && samePerson(guestName, subject);
    }) ?? null
  );
}

/** Names on this card's pre-arrival records that are not the guest — the
 *  screen warns that clinical forms here are filed under the guest, not them. */
export function otherPeopleOnCard(
  guestName: string,
  records: readonly { subjectName: string | null }[],
): string[] {
  const others: string[] = [];
  for (const r of records) {
    const name = r.subjectName?.trim();
    if (!name || samePerson(guestName, name)) continue;
    if (!others.some((o) => o.toLowerCase() === name.toLowerCase())) others.push(name);
  }
  return others;
}

export interface PrefillStay {
  id: string;
  roomCode: string;
  status: "booked" | "checked_in" | "checked_out" | "cancelled";
  checkIn: Date;
  checkOut: Date;
}

/** How far ahead a booking still counts as the stay being filled in: papers
 *  are sometimes prepared before the guest arrives. */
const UPCOMING_DAYS = 7;

const newestFirst = (a: PrefillStay, b: PrefillStay) => b.checkIn.getTime() - a.checkIn.getTime();

/** The guest's current stay, else their most recent one, else one about to start. */
export function pickStay(stays: readonly PrefillStay[], now: Date): PrefillStay | null {
  const live = stays.filter((s) => s.status !== "cancelled").sort(newestFirst);
  const today = istDate(now);
  const horizon = addIstDays(today, UPCOMING_DAYS);
  return (
    live.find((s) => s.status === "checked_in") ??
    live.find((s) => istDate(s.checkIn) <= today) ??
    [...live].reverse().find((s) => istDate(s.checkIn) <= horizon) ??
    null
  );
}

/** Was a form dated `formDate` filled during this stay? A day's grace each side
 *  for paperwork done the evening before arrival or the morning after. */
export function stayCovers(stay: PrefillStay, formDate: string): boolean {
  return (
    stay.status !== "cancelled" &&
    formDate >= addIstDays(istDate(stay.checkIn), -1) &&
    formDate <= addIstDays(istDate(stay.checkOut), 1)
  );
}

export function stayForDate(stays: readonly PrefillStay[], formDate: string): PrefillStay | null {
  return [...stays].sort(newestFirst).find((s) => stayCovers(s, formDate)) ?? null;
}

/**
 * Whether a stored date of birth was actually given as a date.
 *
 * Website forms that ask only for an age are stored as "now minus that many
 * years" (ageToDateOfBirth) so age tags work. That carries a time of day; a
 * real date of birth is midnight, UTC or IST. An invented birthday must never
 * be printed on a consent form.
 */
export function isRecordedBirthDate(dob: Date): boolean {
  const time = dob.toISOString().slice(11);
  return time === "00:00:00.000Z" || time === "18:30:00.000Z";
}

export interface PrefillSources {
  guest: {
    fullName: string;
    dateOfBirth: Date | null;
    gender: string | null;
    phone: string | null;
    email: string | null;
  };
  /** The pre-arrival record picked by pickOwnRecord, decrypted. */
  record: Partial<HealthRecord> | null;
  recordPhone: string | null;
  recordName: string | null;
  /** From the screening-form email behind that record; no column holds it. */
  fatherSpouseName: string | null;
  stay: PrefillStay | null;
  now: Date;
}

export function prefillValues(src: PrefillSources): PrefillValues {
  const { guest, record, stay, now } = src;
  const age = ageFromDob(guest.dateOfBirth);
  const gender = canonicalGender(guest.gender);
  const values: Record<PrefillKey, string | null | undefined> = {
    fullName: hasLetters(guest.fullName) ? guest.fullName : src.recordName,
    dateOfBirth:
      guest.dateOfBirth && isRecordedBirthDate(guest.dateOfBirth) ? istDate(guest.dateOfBirth) : null,
    age: age !== null && age > 0 && age < 120 ? String(age) : null,
    gender: gender ? (gender === "male" ? "Male" : "Female") : guest.gender,
    phone: guest.phone ?? src.recordPhone,
    email: guest.email,
    address: record?.address,
    occupation: record?.occupation,
    maritalStatus: record?.maritalStatus,
    bloodGroup: record?.bloodGroup,
    heightCm: record?.heightCm,
    weightKg: record?.weightKg,
    fatherSpouseName: src.fatherSpouseName,
    emergencyContact: record?.emergencyContact,
    healthIssues: record?.healthIssues,
    medications: record?.medications,
    admissionDate: stay ? istDate(stay.checkIn) : null,
    dischargeDate: stay ? istDate(stay.checkOut) : null,
    roomNumber: stay?.roomCode,
    stayNights: stay ? String(nightsBetween(stay.checkIn, stay.checkOut)) : null,
    today: istDate(now),
  };
  return Object.fromEntries(
    Object.entries(values).flatMap(([key, v]) => (v?.trim() ? [[key, v.trim()]] : [])),
  ) as PrefillValues;
}

/**
 * The answers a new form starts with. Only what fits the field is copied, so a
 * prefilled draft always passes validation. Repeating lists start empty: an
 * entry exists when somebody adds it.
 */
export function prefilledAnswers(def: ClinicalFormDefinition, values: PrefillValues): ClinicalAnswers {
  const answers: ClinicalAnswers = {};
  for (const field of answerFields(def)) {
    const value = field.prefill ? values[field.prefill] : undefined;
    if (!value) continue;
    if (field.type === "text") {
      answers[field.key] = value.replace(/\s*\n\s*/g, ", ").slice(0, ANSWER_LIMITS.text);
    } else if (field.type === "textarea") {
      answers[field.key] = value.slice(0, ANSWER_LIMITS.textarea);
    } else if (field.type === "date") {
      if (isDateString(value)) answers[field.key] = value;
    } else if (field.type === "number") {
      if (/^-?\d+(\.\d+)?$/.test(value)) answers[field.key] = value;
    } else if (field.type === "choice") {
      const match = field.options.find((o) => o.toLowerCase() === value.toLowerCase());
      if (match) answers[field.key] = match;
    }
  }
  return answers;
}
