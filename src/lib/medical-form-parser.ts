import { ALLERGY_OPTIONS, type HealthRecord } from "./health";

/**
 * Parser for trewellness.in's "Pre-Booking Guest Medical Screening Form"
 * notification emails (subject contains "Pre-Booking Guest Medical Screening
 * Form" — checked by the caller, not here).
 *
 * The WordPress plugin behind this form renders the same submission as plain
 * text in at least three different shapes depending on the guest's mail
 * client / plugin version: one label per line with its answer on the line(s)
 * below; the same but with labels wrapped in markdown asterisks and long
 * questions word-wrapped across lines; and — the one that broke a purely
 * line-based parser — a single continuous word-wrapped paragraph with NO
 * line break between a label and its own answer at all (e.g. "First Name
 * Siddharth Last Name Reddy Age 35 Date of Birth 13101990 ...").
 *
 * Rather than parse line-by-line, this scans the ENTIRE message body for
 * occurrences of each known question's text (tolerant of line wraps, since
 * whitespace in the pattern matches across a newline) and treats the text
 * between one recognized label and the next — regardless of whether that
 * span happens to contain line breaks — as that label's answer. This one
 * mechanism handles all three known layouts without special-casing any of
 * them, and keeps working if a future submission mixes layouts within the
 * same email.
 */

export interface MedicalFormContact {
  fullName: string;
  phone: string | null;
  email: string | null;
  city: string | null;
  gender: string | null;
  dateOfBirth: string | null; // ISO yyyy-mm-dd, or null if unparseable
  /** The "Age" the form asks for beside the date of birth. */
  statedAge?: number | null;
  /** No home on Guest or HealthRecord — surfaced via formatMedicalFormNotes(). */
  fatherSpouseName: string | null;
  heardAboutUs: string | null;
  /** Doctor-consultation form only: when they would like the call. */
  consultationPreference: string | null;
  /** Sent through the complimentary doctor consultation form. */
  complimentary?: boolean;
}

export interface MedicalFormSubmission {
  contact: MedicalFormContact;
  health: Partial<HealthRecord>;
}

type FieldKey =
  | "firstName" | "lastName" | "dateOfBirth" | "fatherSpouseName" | "gender"
  | "phone" | "email" | "city" | "heardAboutUs"
  // Present in some submissions (surname titles, passport/visa details for
  // international guests, a returning guest's previous admission date) but
  // with no home on Guest or HealthRecord — recognized purely so their text
  // doesn't bleed into whichever real field precedes them.
  | "ignore"
  | "consultationPreference"
  | keyof HealthRecord;

/** Ordered by appearance in the real form — order doesn't matter for
 *  matching (each is searched for independently), only for readability. */
const LABELS: Array<{ label: string; field: FieldKey }> = [
  { label: "First Name", field: "firstName" },
  { label: "Last Name", field: "lastName" },
  { label: "Age", field: "ignore" },
  { label: "Date of Birth", field: "dateOfBirth" },
  { label: "Father/Spouse name", field: "fatherSpouseName" },
  { label: "Gender", field: "gender" },
  { label: "Height (in cms)", field: "heightCm" },
  { label: "Weight (in kgs)", field: "weightKg" },
  { label: "Blood group", field: "bloodGroup" },
  { label: "Occupation", field: "occupation" },
  { label: "Marital status", field: "maritalStatus" },
  { label: "Mobile Number", field: "phone" },
  { label: "Email", field: "email" },
  { label: "City", field: "city" },
  { label: "Address", field: "address" },
  { label: "Emergency contact name & contact number", field: "emergencyContact" },
  { label: "Do you have any health issues?", field: "hasHealthIssues" },
  { label: "List your health issues", field: "healthIssues" },
  { label: "List your current Medications / Supplements", field: "medications" },
  { label: "1) Have you undergone any surgery in recent years?", field: "recentSurgeries" },
  { label: "2) Are you suffering from any infectious disease or skin disease?", field: "infectiousSkinDisease" },
  { label: "3) Are you suffering from any heart disease or have undergone angioplasty/bypass/open heart surgery?", field: "heartDisease" },
  { label: "4) Do you have any past/present history of psychiatric medication/intervention?", field: "psychiatricHistory" },
  { label: "5) Are you suffering from any kind of kidney/ liver/ lung disease?", field: "kidneyLiverLung" },
  { label: "6) Did you have any episodes of seizure/epilepsy in the past 5 years?", field: "seizures" },
  { label: "7) Do you suffer from any type of hernia?", field: "hernia" },
  { label: "8) Are you physically or visually disabled in anyway?", field: "disability" },
  { label: "9) Can you walk 1 Kilometre without support?", field: "canWalk1km" },
  { label: "10) Are you suffering from any allergies?", field: "allergies" },
  { label: "11) Have you become reliant on any of the below substances?", field: "substanceReliance" },
  // "From"/"To" (the check-in/check-out dates) are deliberately NOT anchors
  // here — as bare one-word labels, scanning the whole document for them
  // would false-match ordinary occurrences of "to" in free-text answers.
  // They're extracted from inside the purposeOfVisit span instead — see
  // splitPurposeAndDates() below.
  { label: "12) Purpose of your visit to trē wellness?", field: "purposeOfVisit" },
  { label: "14) Preferred type of accommodation", field: "accommodationType" },
  { label: "Previous date of admission", field: "ignore" },
  { label: "How did you come to know about trē wellness?", field: "heardAboutUs" },
  // Doctor-consultation form only. Sent TWICE under one wording — once for
  // the date, once for the time — which buildSpans already folds into one
  // field's lines rather than letting the second overwrite the first.
  { label: "When would you like to schedule your doctor's consultation?", field: "consultationPreference" },
  { label: "Have you been to any other naturopathy / ayurveda / wellness centre before?", field: "priorWellnessExperience" },
  { label: "If yes, please mention name and duration of stay", field: "priorWellnessDetails" },
  { label: "Passport number", field: "ignore" },
  { label: "Date of issue", field: "ignore" },
  { label: "Place of issue", field: "ignore" },
  { label: "Visa duration", field: "ignore" },
];

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Builds a regex that finds this label's text anywhere in a raw message
 * body — tolerant of a line wrap in the middle of the label (\s+ between
 * words matches a newline too), an optional leading "N) " (any digits, so a
 * future re-numbering doesn't break it), and "trē" vs "tre". Boundaries use
 * lookaround rather than \b so a label ending in punctuation (most of them,
 * being questions) still can't match as a substring of a longer word.
 */
function buildLabelPattern(label: string): RegExp {
  const core = label.replace(/^\d+\)\s*/, "");
  const words = core.split(/\s+/).filter(Boolean).map((w) => {
    const escaped = escapeRegex(w);
    return /tr[eē]/i.test(w) ? escaped.replace(/tr[eē]/i, "tr[eē]") : escaped;
  });
  const corePattern = words.join("\\s+");
  return new RegExp(
    `(?<![a-zA-Z0-9])(?:\\d+\\)\\s*)?${corePattern}(?![a-zA-Z0-9])`,
    "gi",
  );
}

const LABEL_PATTERNS = LABELS.map((l) => ({ field: l.field, regex: buildLabelPattern(l.label) }));

const CONTACT_FIELDS = new Set<FieldKey>([
  "firstName", "lastName", "dateOfBirth", "fatherSpouseName", "gender",
  "phone", "email", "city", "heardAboutUs",
  // Not health data, and not a HealthRecord key — listed so it is read off
  // the contact side only and never written into the encrypted record as a
  // field nothing there defines.
  "consultationPreference",
]);

// Multi-line answers (checkbox questions) keep every line as a separate array
// entry; everything else joins wrapped lines with a space into one string.
// (allergies is handled separately below — it also has a companion
// allergyDetails free-text field a "Please explain in detail:" follow-up
// needs to land in, unlike substanceReliance which has no detail field.)
const ARRAY_FIELDS = new Set<FieldKey>(["substanceReliance"]);
const JOIN_WITH_COMMA = new Set<FieldKey>(["healthIssues"]);
const YES_NO_DETAIL_FIELDS = new Set<FieldKey>([
  "recentSurgeries", "infectiousSkinDisease", "heartDisease", "psychiatricHistory",
  "kidneyLiverLung", "seizures", "hernia", "disability", "canWalk1km",
]);

/** Extracts a leading yes/no/none token from freeform text (the rest of the
 *  line often runs straight into the question's own "if yes, please
 *  specify" follow-up with no separator at all in the flattened-paragraph
 *  layout) — "none" is checked before "no" since it's the longer match. */
function extractLeadingFlag(text: string): { flag: boolean; rest: string } | null {
  const m = /^\s*(none|yes|no)\b/i.exec(text);
  if (!m) return null;
  return { flag: m[1].toLowerCase() === "yes", rest: text.slice(m[0].length) };
}

/**
 * A yes/no question's own conditional follow-up prompt ("If yes, please
 * give details:", "Please explain in detail:", "If others, please
 * specify") sometimes runs directly into the guest's actual answer with no
 * separator besides the prompt's own trailing colon (or, for "If others,
 * please specify", no colon at all — trimmed to whatever text follows
 * "please <verb...>"). Its exact wording differs per question and isn't
 * hard-coded here for every one of them — stripped generically so it
 * doesn't get glued onto the front of the guest's answer.
 */
function stripLeadingPrompt(text: string): string {
  const cleaned = text.trim();
  const withColon = /^(?:if\s+\w+\s*,?\s*)?please\s+[^:]*:\s*/i.exec(cleaned);
  if (withColon) return cleaned.slice(withColon[0].length).trim();
  const noColon = /^(?:if\s+\w+\s*,?\s*)?please\s+\S+(?:\s+\S+){0,4}\s+/i.exec(cleaned);
  if (noColon) return cleaned.slice(noColon[0].length).trim();
  return cleaned;
}

/** For a plain contact field whose value might run straight into its own
 *  "If <x>, please specify" follow-up (e.g. "How did you come to know
 *  about us?" -> "Others If others, please specify ..."), keep only the
 *  answer itself. */
function stripTrailingIfClause(text: string): string {
  const m = /^(.*?)\s+if\s+\w+\b/i.exec(text);
  return (m ? m[1] : text).trim();
}

const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

function monthIndex(word: string): number {
  const w = word.toLowerCase();
  return MONTHS.findIndex((m) => m === w || (w.length >= 3 && m.startsWith(w)));
}

/** A two-digit year in a birth date is the latest one that is not in the future. */
const fullYear = (y: string, today: Date) => {
  if (y.length === 4) return Number(y);
  const n = Number(y);
  return n > today.getUTCFullYear() % 100 ? 1900 + n : 2000 + n;
};

/** A real calendar day a living guest could have been born on, or null. */
function birthDay(year: number, month: number, day: number, today: Date): string | null {
  const d = new Date(Date.UTC(year, month, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month || d.getUTCDate() !== day) return null;
  const yearAgo = Date.UTC(today.getUTCFullYear() - 1, today.getUTCMonth(), today.getUTCDate());
  // This year's dates are the day the form was filled in, typed in the wrong box.
  if (year < 1900 || d.getTime() > yearAgo) return null;
  return d.toISOString().slice(0, 10);
}

/**
 * A date of birth as guests type it: "28th November 1995", "29 oct 1987",
 * "July 27, 1992", "23/01/2000", "25.03.83", "10-01-81", "28/10/ 1997",
 * "13101990", "13/101990", or "1990-10-13" -> ISO yyyy-mm-dd, or null.
 * Numbers are read day first (the Indian habit) unless only month first makes
 * a date, as in "05/23/1980". A month and year alone is not a date of birth.
 * Built from UTC parts, never by handing the string to the Date constructor,
 * which reads a bare date as local midnight and can shift it a day.
 */
export function parseBirthDate(raw: string, today: Date = new Date()): string | null {
  const s = raw
    .replace(/(\d)\s*(?:st|nd|rd|th)(?![a-z])/i, "$1")
    .replace(/[>*,]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\.$/, "");
  let m: RegExpExecArray | null;

  // Year first: unambiguous, and what the website's date picker sends.
  if ((m = /^(\d{4}) ?[-/.] ?(\d{1,2}) ?[-/.] ?(\d{1,2})$/.exec(s))) return birthDay(+m[1], +m[2] - 1, +m[3], today);

  // Day, month, year with any of the usual separators, or none between two of them.
  m =
    /^(\d{1,2}) ?[-/. ] ?(\d{1,2}) ?[-/. ] ?(\d{4}|\d{2})$/.exec(s) ??
    /^(\d{1,2}) ?[-/.] ?(\d{2})((?:19|20)\d{2})$/.exec(s) ??
    /^(\d{2})(\d{2}) ?[-/.]? ?((?:19|20)\d{2})$/.exec(s);
  if (m) {
    const [first, second] = [+m[1], +m[2]];
    const [day, month] = second > 12 && first <= 12 ? [second, first] : [first, second];
    return birthDay(fullYear(m[3], today), month - 1, day, today);
  }

  if ((m = /^(\d{1,2}) ?[-/.]? ?([a-z]+) ?[-/.]? ?(\d{4}|\d{2})$/i.exec(s))) {
    const month = monthIndex(m[2]);
    return month === -1 ? null : birthDay(fullYear(m[3], today), month, +m[1], today);
  }

  if ((m = /^([a-z]+) ?[-/.]? ?(\d{1,2}) ?[-/. ] ?(\d{4})$/i.exec(s))) {
    const month = monthIndex(m[1]);
    return month === -1 ? null : birthDay(+m[3], month, +m[2], today);
  }

  return null;
}

/** The age beside "Date of Birth". Anchored to that label, because "age" is
 *  also an ordinary word in the health answers. */
function statedAge(text: string): number | null {
  const m = /(?<![A-Za-z])Age\s*:?\s*(\d{1,3})\s*(?:years?|yrs?)?\.?\s*:?\s*(?=Date\s+of\s+Birth|DOB(?![A-Za-z]))/i.exec(text);
  const age = m ? Number(m[1]) : 0;
  return age >= 5 && age <= 110 ? age : null;
}

/**
 * Bare 10-digit Indian mobiles get +91; anything already carrying a country
 * code is normalized to E.164. Returns null if it can't be made plausible.
 */
function normalizeFormPhone(raw: string): string | null {
  const compact = raw.replace(/[^\d+]/g, "");
  if (!compact) return null;
  // Collapse repeated pluses and drop any that aren't leading. A guest typing
  // "+1508…" into a field that already shows a "+" gives "++1508…", and that
  // single stray character used to fail the pattern below and return null —
  // which discards the ENTIRE submission, health answers included. One real
  // screening form (Marc Boesch, 25 Aug) was lost exactly this way.
  const hadPlus = compact.startsWith("+");
  const bare = compact.replace(/\+/g, "");
  if (!bare) return null;
  const digits = hadPlus ? `+${bare}` : bare;
  if (digits.startsWith("+")) return /^\+[1-9]\d{6,14}$/.test(digits) ? digits : null;
  if (/^[6-9]\d{9}$/.test(digits)) return `+91${digits}`;
  const withPlus = `+${digits}`;
  return /^\+[1-9]\d{6,14}$/.test(withPlus) ? withPlus : null;
}

interface Anchor {
  field: FieldKey;
  start: number;
  end: number;
}

/** Finds every known label's occurrence in the text, then keeps only a
 *  non-overlapping, position-ordered subset (earliest start wins; on a tie,
 *  the longer match wins) — a label embedded inside another's answer text
 *  can't happen with real submissions, but this keeps the result well
 *  defined even if it ever does. */
function findAnchors(text: string): Anchor[] {
  const all: Anchor[] = [];
  for (const { field, regex } of LABEL_PATTERNS) {
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text))) {
      all.push({ field, start: m.index, end: m.index + m[0].length });
      if (m[0].length === 0) regex.lastIndex += 1;
    }
  }
  all.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));
  const result: Anchor[] = [];
  let cursor = -1;
  for (const a of all) {
    if (a.start < cursor) continue;
    result.push(a);
    cursor = a.end;
  }
  return result;
}

/** The text between one anchor and the next, split back into lines so
 *  multi-select (checkbox) answers that DO still land on their own line
 *  (every real submission's checklists do, even the ones with no line break
 *  between a plain label and its own single-line answer) stay separate
 *  array entries; a trailing mailer signature is dropped defensively in
 *  case it isn't caught by a following anchor. */
function buildSpans(text: string, anchors: Anchor[]): Map<FieldKey, string[]> {
  const map = new Map<FieldKey, string[]>();
  for (let i = 0; i < anchors.length; i++) {
    const start = anchors[i].end;
    const end = i + 1 < anchors.length ? anchors[i + 1].start : text.length;
    const lines = text
      .slice(start, end)
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !/^sent from\b/i.test(l));
    if (!lines.length) continue;
    map.set(anchors[i].field, [...(map.get(anchors[i].field) ?? []), ...lines]);
  }
  return map;
}

/**
 * The visit-purpose checklist and its check-in/check-out dates run together
 * with no separator in the flattened layout ("...Rejuvenation From
 * 2026-08-05 To 2026-08-20"). Pulled apart with one bounded regex instead of
 * treating "From"/"To" as document-wide anchors, which would false-match
 * the ordinary word "to" anywhere in free-text answers.
 */
function splitPurposeAndDates(
  fieldLines: string[],
): { purpose: string[]; checkIn: string | null; checkOut: string | null } {
  const joined = fieldLines.join("\n");
  const m = /^([\s\S]*?)\bFrom\s+([\s\S]+?)\s+To\s+([\s\S]+)$/i.exec(joined);
  if (!m) return { purpose: fieldLines, checkIn: null, checkOut: null };
  const purpose = m[1].split("\n").map((l) => l.trim()).filter(Boolean);
  return { purpose, checkIn: m[2].trim(), checkOut: m[3].trim() };
}

/** Splits a checkbox-answer span into recognized options vs. free-text
 *  detail. Handles both a real option landing on its own exact line (the
 *  common case) and one glued straight onto the label with no line break at
 *  all, immediately followed by its "please explain" follow-up. */
function parseAllergies(fieldLines: string[]): { options: string[]; detail: string } {
  const isExactOption = (l: string) =>
    (ALLERGY_OPTIONS as readonly string[]).some((o) => o.toLowerCase() === l.toLowerCase());
  const options: string[] = [];
  const remainder: string[] = [];
  for (const l of fieldLines) {
    if (isExactOption(l)) options.push(l.trim());
    else remainder.push(l);
  }
  let text = remainder.join(" ").trim();
  const byLength = [...ALLERGY_OPTIONS].sort((a, b) => b.length - a.length);
  for (const o of byLength) {
    if (text.toLowerCase().startsWith(o.toLowerCase())) {
      const after = text.slice(o.length);
      if (after === "" || /^[^a-z0-9]/i.test(after)) {
        options.push(o);
        text = after.trim();
        break;
      }
    }
  }
  // The doctor-consultation form writes "Food , test" — the chosen option
  // and the free-text detail on one line, comma separated — so once the
  // option is taken off the front a stray separator is left behind.
  return { options, detail: stripLeadingPrompt(text).replace(/^[,;·\-\s]+/, "") };
}

/**
 * Returns null if the body doesn't contain at least a name and a phone
 * number — callers fall back to normal inbound-email handling in that case.
 */
/**
 * The Complimentary Doctor Consultation Request form (trewellness.in).
 *
 * Identified by this sentence in the BODY rather than by a subject line:
 * unlike the screening form, we have its body format from the site's own
 * spec but not the subject its mailer uses, and guessing one would silently
 * send every submission down the generic path.
 */
export const DOCTOR_CONSULTATION_BODY_MARKER =
  "Complimentary Doctor Consultation Request";

/**
 * Maps the doctor-consultation form's wording onto the labels the screening
 * parser already knows, so one parser serves both.
 *
 * Only two rewrites are needed, and both are confined to this form:
 *
 *  • it sends ONE "Name" where the screening form sends "First Name" and
 *    "Last Name". A bare "Name" anchor could never be added to the shared
 *    label list — it would match inside "First Name", "Last Name" and
 *    "Father/Spouse name" and corrupt every screening submission — but it is
 *    safe here, because this form has no such labels.
 *  • its "Preferred Check-in Dates : A To B" is the same A-to-B range the
 *    screening form appends to the visit purpose, so it is rewritten to the
 *    "From" the existing splitPurposeAndDates() already reads.
 *
 * The numbered section headings are dropped: they are not labels, so they
 * would otherwise be swallowed into the answer before them.
 */
export function normalizeDoctorConsultationBody(rawText: string): string {
  return rawText
    // First: a forward that kept the form's bold labels reads "*Name* : …", and
    // the asterisk between the label and its colon defeats every rewrite below.
    .replace(/\*/g, "")
    .replace(/\b\d+\.\s*(?:Your Information|About Your Health)\b/gi, "\n")
    // Not the "Name" inside "First Name" / "Last Name": forms with both fields
    // come through here too, and rewriting those loses the surname.
    .replace(/(?<![A-Za-z/])(?<!(?:First|Last)\s+)Name\s*:/g, "First Name :")
    .replace(/\bPreferred\s*Check[\s-]*in\s*Dates?\s*:/gi, " From ")
    // Last, once the labels above are in screening-form wording: this form
    // separates label from answer with " : " where the screening form uses
    // nothing at all. The parser ignores separators and takes everything
    // between two labels, so an unstripped colon became the first character
    // of every single value. Spaces on both sides are required, which leaves
    // a time like "6:00 PM" untouched.
    .replace(/\s+:\s+/g, " ");
}

export function parseMedicalScreeningForm(rawText: string): MedicalFormSubmission | null {
  // Markdown asterisks around a label are pure decoration in every known
  // layout — stripped once up front rather than tolerated at every site
  // that reads captured text.
  const text = rawText.replace(/\r\n/g, "\n").replace(/\*/g, "");

  const anchors = findAnchors(text);
  if (!anchors.length) return null;
  const values = buildSpans(text, anchors);

  const firstName = values.get("firstName")?.[0] ?? "";
  const lastName = values.get("lastName")?.[0] ?? "";
  const fullName = `${firstName} ${lastName}`.trim();
  const phoneRaw = values.get("phone")?.[0];
  const phone = phoneRaw ? normalizeFormPhone(phoneRaw) : null;
  if (!fullName || !phone) return null;

  const contact: MedicalFormContact = {
    fullName,
    phone,
    // The mailer sometimes renders an auto-linked address as "x@y.com
    // [x@y.com]" in plain text — the bracketed repeat isn't a separate value.
    email: values.get("email")?.[0]?.replace(/\s*\[.*?\]\s*$/, "").toLowerCase() ?? null,
    city: values.get("city")?.[0] ?? null,
    gender: values.get("gender")?.[0]?.toLowerCase() ?? null,
    consultationPreference: values.get("consultationPreference")?.join(" · ") ?? null,
    dateOfBirth: (() => {
      const lines = values.get("dateOfBirth");
      if (!lines) return null;
      // A long date wraps onto a second line in the email.
      return parseBirthDate(lines.join(" ")) ?? parseBirthDate(lines[0]);
    })(),
    statedAge: statedAge(text),
    fatherSpouseName: values.get("fatherSpouseName")?.[0] ?? null,
    heardAboutUs: (() => {
      const raw = values.get("heardAboutUs")?.[0];
      return raw ? stripTrailingIfClause(raw) : null;
    })(),
  };

  const health: Partial<HealthRecord> = {};
  for (const [field, fieldLines] of values) {
    if (field === "ignore" || CONTACT_FIELDS.has(field)) continue;

    if (field === "hasHealthIssues") {
      const leading = extractLeadingFlag(fieldLines.join(" "));
      if (leading) health.hasHealthIssues = leading.flag;
      continue;
    }
    if (field === "priorWellnessExperience") {
      const leading = extractLeadingFlag(fieldLines.join(" "));
      if (leading) health.priorWellnessExperience = leading.flag;
      continue;
    }
    if (field === "purposeOfVisit") {
      const { purpose, checkIn, checkOut } = splitPurposeAndDates(fieldLines);
      if (purpose.length) health.purposeOfVisit = purpose.join(", ");
      if (checkIn) health.preferredCheckIn = checkIn;
      if (checkOut) health.preferredCheckOut = checkOut;
      continue;
    }
    if (YES_NO_DETAIL_FIELDS.has(field)) {
      const leading = extractLeadingFlag(fieldLines.join(" "));
      (health as Record<string, unknown>)[field] = {
        flag: leading?.flag ?? false,
        detail: leading ? stripLeadingPrompt(leading.rest) : "",
      };
      continue;
    }
    if (field === "allergies") {
      const { options, detail } = parseAllergies(fieldLines);
      if (options.length) health.allergies = options;
      if (detail) health.allergyDetails = detail;
      continue;
    }
    if (ARRAY_FIELDS.has(field)) {
      (health as Record<string, unknown>)[field] = fieldLines;
      continue;
    }
    if (JOIN_WITH_COMMA.has(field)) {
      (health as Record<string, unknown>)[field] = fieldLines.join(", ");
      continue;
    }
    // Plain text field — wrapped lines join with a space, not a newline.
    (health as Record<string, unknown>)[field] = fieldLines.join(" ");
  }

  return { contact, health };
}

/** The two fields with no home on Guest or HealthRecord, formatted for
 *  Enquiry.intakeNotes so nothing from the form is silently dropped. */
export function formatMedicalFormNotes(contact: MedicalFormContact): string | undefined {
  const lines: string[] = [];
  if (contact.fatherSpouseName) lines.push(`Father/Spouse name: ${contact.fatherSpouseName}`);
  if (contact.heardAboutUs) lines.push(`How they heard about us: ${contact.heardAboutUs}`);
  // The doctor-consultation form's requested slot. It has no column of its
  // own — booking the call is a human decision — so it goes where the rep
  // reads it before making that call.
  if (contact.consultationPreference) {
    lines.push(`Requested consultation: ${contact.consultationPreference}`);
  }
  return lines.length ? lines.join("\n") : undefined;
}

/** The mailer's subject is stable — anchoring on it (not sniffing the body,
 *  which has no colons for the generic website-form label-scanner to key
 *  off) is both simpler and more precise. */
export const MEDICAL_FORM_SUBJECT_SUBSTRING = "Pre-Booking Guest Medical Screening Form";

/**
 * The form as it was before February 2026: ONE "Name" field where it later asked
 * for "First Name" and "Last Name", "DOB" for "Date of Birth", and "Height" /
 * "Weight" without their units. About a thousand emails from December 2024 to
 * January 2026 are in this shape, and none of them parsed — which is why no
 * health record exists for any of them.
 *
 * Tried only when the current labels find no name, and only on the screening
 * form's own subject, so it cannot change how a current form is read. Rewriting
 * the old labels into the new ones lets the one parser serve both.
 */
export function legacyFormLabels(text: string): string {
  return text
    .replace(/^\s*Name(?=\s)/, "First Name")
    .replace(/(?<![A-Za-z/])DOB(?![A-Za-z])/g, "Date of Birth")
    .replace(/(?<![A-Za-z(/])Height(?!\s*\()/g, "Height (in cms)")
    .replace(/(?<![A-Za-z(/])Weight(?!\s*\()/g, "Weight (in kgs)");
}

/** "Re: …" — a reply to a form notification, not a fresh one. */
export function isReplySubject(subject: string | null | undefined): boolean {
  return /^\s*re\s*:/i.test(subject ?? "");
}

/** Whether an email with this subject is the screening form itself: the
 *  mailer's notification or a forward of it, not a reply about it. */
export function isScreeningFormSubject(subject: string | null | undefined): boolean {
  return !isReplySubject(subject) && (subject?.includes(MEDICAL_FORM_SUBJECT_SUBSTRING) ?? false);
}

/**
 * The form carried by an email, if it carries one: the screening form (by
 * subject) or the complimentary doctor-consultation request (by a body
 * phrase). Null when neither, or when the body is missing a name or a phone.
 *
 * Quote markers are stripped first, so a form that was FORWARDED to the shared
 * mailbox ("Fwd: New Lead: Pre-Booking Guest Medical Screening Form") reads the
 * same as the original — that is how front office re-sends one that was missed.
 */
export function parseFormEmail(subject: string | null | undefined, rawText: string): MedicalFormSubmission | null {
  const text = rawText
    .replace(/^[ \t]*(?:>[ \t]*)+/gm, "")
    // Forwarding from Gmail turns a phone number into a link, which reads as
    // "+919800000000 <+91%2098000%2000000>" or "+15085550100 <(508)%20555-0100>"
    // in plain text. Left in, the digits doubled up, the number was rejected and
    // the WHOLE form was dropped.
    .replace(/[ \t]*<(?=[+(])(?:%[0-9A-Fa-f]{2}|[\d +().-])+>/g, "");
  if (subject?.includes(MEDICAL_FORM_SUBJECT_SUBSTRING)) {
    const submission = parseMedicalScreeningForm(text) ?? parseMedicalScreeningForm(legacyFormLabels(text));
    if (submission) return submission;
  }
  if (text.includes(DOCTOR_CONSULTATION_BODY_MARKER)) {
    const submission = parseMedicalScreeningForm(normalizeDoctorConsultationBody(text));
    return submission && { ...submission, contact: { ...submission.contact, complimentary: true } };
  }
  return null;
}

/** Whether an email is the complimentary doctor consultation form (or a forward
 *  of it), rather than the screening form or a reply about either. */
export function isConsultationFormEmail(subject: string | null | undefined, body: string): boolean {
  return !isReplySubject(subject) && !isScreeningFormSubject(subject) && body.includes(DOCTOR_CONSULTATION_BODY_MARKER);
}

/** The source of a lead a pre-arrival form opens. */
export function formLeadSource(contact: Pick<MedicalFormContact, "complimentary">) {
  return contact.complimentary ? ("complimentary" as const) : ("pre_arrival" as const);
}

/** First lines formatMedicalFormNotes and createFormLead write, and nothing
 *  else does. */
const FORM_LEAD_NOTES_RE =
  /^(Father\/Spouse name:|How they heard about us:|Requested consultation:|Screening form filled in for|Shares the phone number)/;

/**
 * Whether a lead stored as `email` was in fact opened by a pre-arrival form:
 * its first email is the form, or it has no email on it and its notes are the
 * ones a form writes. An enquiry whose first email was something else stays an
 * email enquiry, whatever the guest sent later.
 */
export function wasOpenedByForm(
  firstEmail: { subject: string | null; body: string } | null,
  intakeNotes: string | null,
): boolean {
  if (!firstEmail) return FORM_LEAD_NOTES_RE.test(intakeNotes ?? "");
  if (isReplySubject(firstEmail.subject)) return false;
  return isScreeningFormSubject(firstEmail.subject) || firstEmail.body.includes(DOCTOR_CONSULTATION_BODY_MARKER);
}

/** Of the leads wasOpenedByForm accepts, whether the consultation form was the
 *  one. Only that form asks for a consultation slot, which is what a lead with
 *  no email on it has to go by. */
export function wasOpenedByConsultationForm(
  firstEmail: { subject: string | null; body: string } | null,
  intakeNotes: string | null,
): boolean {
  if (!wasOpenedByForm(firstEmail, intakeNotes)) return false;
  if (!firstEmail) return /^Requested consultation:/m.test(intakeNotes ?? "");
  return isConsultationFormEmail(firstEmail.subject, firstEmail.body);
}

/** A form's answers about the person, which live on the guest or the lead rather
 *  than in the health record. Unanswered ones are left out. */
export function formContactDetails(contact: MedicalFormContact): { label: string; value: string }[] {
  const rows: [string, string | null][] = [
    ["Name", contact.fullName],
    [
      "Date of birth",
      contact.dateOfBirth &&
        new Date(contact.dateOfBirth).toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }),
    ],
    ["Age", contact.statedAge ? String(contact.statedAge) : null],
    ["Gender", contact.gender],
    ["Mobile number", contact.phone],
    ["Email", contact.email],
    ["City", contact.city],
    ["Father / spouse name", contact.fatherSpouseName],
    ["How they heard about us", contact.heardAboutUs],
    ["Requested consultation", contact.consultationPreference],
  ];
  return rows.flatMap(([label, value]) => (value ? [{ label, value }] : []));
}
