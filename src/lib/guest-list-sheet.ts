/**
 * Reading the retreat's "GUEST LISTS" spreadsheet (the STAY and PAID STAY tabs)
 * into one visit per person per stay. Pure — the script does the reading of
 * the file and the writing to the database.
 *
 * THE DATES ARE THE HARD PART. Early rows were typed month/day/year; later
 * ones day/month/year, into a sheet set to month/day. So "10/04/25" (10 April)
 * is stored as 4 October, while "13/04/25" could not be converted and stayed
 * text. Neither the stored value nor a single rule is right. Each date is
 * therefore read BOTH ways from the text as typed, and the reading kept is the
 * one where departure − arrival matches the nights column; where both still
 * fit, the one that sits with the rows around it (the sheet runs in date
 * order). Anything that cannot be reconciled is imported and flagged, never
 * quietly guessed.
 */

export type Cell = string;

/** One spreadsheet row, as the text each cell SHOWS. */
export interface SheetRow {
  /** Spreadsheet row number, 1-based. */
  row: number;
  arrival: Cell;
  departure: Cell;
  name: Cell;
  phone: Cell;
  email: Cell;
  nationality: Cell;
  occupancy: Cell;
  nights: Cell;
  payment: Cell;
  age: Cell;
  reference: Cell;
  comments: Cell;
  location: Cell;
  retarget: Cell;
  otherProperties: Cell;
  /** Set when the occupancy cell is merged down over several rows. */
  partyKey?: string | null;
}

export type PaymentType = "paid" | "complimentary" | "gift_voucher" | "unknown";

export interface VisitDraft {
  sourceKey: string;
  staySheetRow: number | null;
  paidSheetRow: number | null;
  /** yyyy-mm-dd */
  arrivalDate: string | null;
  departureDate: string | null;
  nights: number | null;
  dayVisit: boolean;
  didNotArrive: boolean;
  guestName: string;
  phone: string | null;
  email: string | null;
  nationality: string | null;
  occupancy: string | null;
  partyKey: string | null;
  paymentType: PaymentType;
  age: number | null;
  details: Record<string, string>;
  issues: string[];
}

const DAY_MS = 86_400_000;
const MAX_STAY_NIGHTS = 60;
const FIRST_YEAR = 2024;
const LAST_YEAR = 2028;

const clean = (s: string | undefined | null) =>
  // Pasted phone numbers carry invisible direction marks.
  (s ?? "").replace(/[​-‏‪-‮⁦-⁩﻿]/g, "").replace(/\s+/g, " ").trim();

export const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);
const dayTime = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const shortDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

function validDay(y: number, m: number, d: number): number | null {
  if (y < FIRST_YEAR || y > LAST_YEAR || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const t = Date.UTC(y, m - 1, d);
  return new Date(t).getUTCDate() === d ? t : null;
}

/** Every date the typed text could mean: day/month and month/day. */
export function dateReadings(raw: string): { t: number; dayFirst: boolean }[] {
  const m = clean(raw).match(/^(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{2}|\d{4})$/);
  if (!m) return [];
  const [a, b] = [Number(m[1]), Number(m[2])];
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const out: { t: number; dayFirst: boolean }[] = [];
  const dmy = validDay(y, b, a);
  const mdy = validDay(y, a, b);
  if (dmy !== null) out.push({ t: dmy, dayFirst: true });
  if (mdy !== null && mdy !== dmy) out.push({ t: mdy, dayFirst: false });
  return out;
}

export function parseNights(raw: string): { nights: number | null; dayVisit: boolean } {
  const v = clean(raw).toUpperCase();
  if (/DAY\s*(TOUR|TRIP|VISIT)/.test(v)) return { nights: 0, dayVisit: true };
  const n = /^\d{1,3}$/.test(v) ? Number(v) : null;
  return { nights: n, dayVisit: n === 0 };
}

export interface ResolvedDates {
  arrivalDate: string | null;
  departureDate: string | null;
  issues: string[];
}

interface Pair {
  a: number;
  d: number;
}

/** Resolve every row's dates together — each uncertain row leans on its neighbours. */
export function resolveDates(rows: { arrival: string; departure: string; nights: string }[]): ResolvedDates[] {
  const info = rows.map((r) => {
    const arrivals = dateReadings(r.arrival).map((x) => x.t);
    const departures = dateReadings(r.departure).map((x) => x.t);
    const { nights, dayVisit } = parseNights(r.nights);
    const fits: Pair[] = [];
    for (const a of arrivals) {
      for (const d of departures) {
        const gap = Math.round((d - a) / DAY_MS);
        const ok = dayVisit ? gap === 0 : nights !== null ? gap === nights : gap >= 0 && gap <= MAX_STAY_NIGHTS;
        if (ok) fits.push({ a, d });
      }
    }
    return { arrivals, departures, nights, dayVisit, fits };
  });

  // Rows with only one possible arrival that also fits the nights are the
  // fixed points the uncertain ones are placed against.
  const anchors: (number | null)[] = info.map((i) => {
    const distinct = new Set(i.fits.map((f) => f.a));
    return distinct.size === 1 ? i.fits[0].a : null;
  });
  const expectedAt = (index: number): number | null => {
    const near: number[] = [];
    for (const step of [-1, 1]) {
      let found = 0;
      for (let k = index + step; k >= 0 && k < anchors.length && found < 5; k += step) {
        const a = anchors[k];
        if (a !== null) {
          near.push(a);
          found++;
        }
      }
    }
    if (!near.length) return null;
    near.sort((x, y) => x - y);
    return near[Math.floor(near.length / 2)];
  };

  return info.map((i, index) => {
    const raw = rows[index];
    const issues: string[] = [];
    const expected = expectedAt(index);
    const distance = (t: number) => (expected === null ? 0 : Math.abs(t - expected));
    let arrival: number | null = null;
    let departure: number | null = null;

    if (i.fits.length) {
      const best = [...i.fits].sort((x, y) => distance(x.a) - distance(y.a))[0];
      arrival = best.a;
      departure = best.d;
    } else {
      arrival = [...i.arrivals].sort((x, y) => distance(x) - distance(y))[0] ?? null;
      // A mistyped arrival YEAR: months from its neighbours, while departure
      // minus nights lands right among them. Two fields outvote one.
      const repaired =
        arrival !== null && expected !== null && i.nights !== null && distance(arrival) > 180 * DAY_MS
          ? i.departures.map((d) => ({ a: d - i.nights! * DAY_MS, d })).find((f) => distance(f.a) <= 14 * DAY_MS)
          : undefined;
      if (repaired) {
        arrival = repaired.a;
        departure = repaired.d;
        issues.push(`arrival "${clean(raw.arrival)}" looks mistyped: read as ${shortDate(isoDay(repaired.a))} from the departure and nights`);
      } else if (arrival !== null) {
        const from = arrival;
        departure = i.departures.filter((d) => d >= from && d - from <= MAX_STAY_NIGHTS * DAY_MS).sort((x, y) => x - y)[0] ?? null;
      }
      if (arrival === null) {
        issues.push(clean(raw.arrival) ? `arrival date "${clean(raw.arrival)}" could not be read` : "no arrival date");
      } else if (!repaired && departure !== null && i.nights !== null) {
        const apart = Math.round((departure - arrival) / DAY_MS);
        issues.push(`nights column says "${clean(raw.nights)}" but the dates are ${apart} night${apart === 1 ? "" : "s"} apart`);
      } else if (!repaired && (clean(raw.departure) || i.nights !== null)) {
        issues.push(
          `dates do not match: sheet has arrival "${clean(raw.arrival)}", departure "${clean(raw.departure)}", nights "${clean(raw.nights)}"`,
        );
      }
    }
    if (arrival !== null && expected !== null && distance(arrival) > 45 * DAY_MS) {
      issues.push(`arrival ${shortDate(isoDay(arrival))} is far from the dates around it on the sheet — check it`);
    }
    return {
      arrivalDate: arrival === null ? null : isoDay(arrival),
      departureDate: departure === null ? null : isoDay(departure),
      issues,
    };
  });
}

const NO_VALUE = /^(not\s*given|na|n\/a|nil|none|-+|no\s*number|no\s*whats\s*app|no\s*email|no\s*mail)?$/i;

export function normalizeSheetPhone(raw: string, nationality: string | null): { phone: string | null; issue: string | null } {
  const v = clean(raw);
  if (NO_VALUE.test(v)) return { phone: null, issue: null };
  const digits = v.replace(/\D/g, "");
  const indian = !nationality || nationality === "INDIAN";
  if (/^[6-9]\d{9}$/.test(digits) && (indian || !v.startsWith("+"))) return { phone: `+91${digits}`, issue: null };
  if (/^91[6-9]\d{9}$/.test(digits)) return { phone: `+${digits}`, issue: null };
  if (/^0[6-9]\d{9}$/.test(digits)) return { phone: `+91${digits.slice(1)}`, issue: null };
  if (/^1[2-9]\d{9}$/.test(digits)) return { phone: `+${digits}`, issue: null };
  if (digits.length >= 11 && digits.length <= 15) return { phone: `+${digits}`, issue: null };
  return { phone: null, issue: `phone "${v}" is not a complete number` };
}

export function normalizeEmail(raw: string): { email: string | null; issue: string | null } {
  const v = clean(raw).toLowerCase();
  if (NO_VALUE.test(v)) return { email: null, issue: null };
  return /^[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}$/.test(v) ? { email: v, issue: null } : { email: null, issue: `email "${clean(raw)}" is not a valid address` };
}

export function normalizeOccupancy(raw: string): string | null {
  const v = clean(raw).toUpperCase();
  if (!v) return null;
  if (/DAY\s*(TOUR|TRIP)/.test(v)) return "day_tour";
  if (/^SING/.test(v)) return "single";
  if (/^DOU?BL?E|^DOBLE|^DOUB/.test(v)) return "double";
  if (/^TRIPLE/.test(v)) return "triple";
  return "group";
}

export function normalizeNationality(raw: string): string | null {
  const v = clean(raw).toUpperCase();
  if (!v) return null;
  if (v === "USA" || v === "US") return "US";
  if (v === "INDIA") return "INDIAN";
  return v;
}

export function paymentFrom(raw: string): { type: PaymentType; didNotArrive: boolean; issue: string | null } {
  const v = clean(raw).toUpperCase();
  if (!v) return { type: "unknown", didNotArrive: false, issue: null };
  if (v === "PAID") return { type: "paid", didNotArrive: false, issue: null };
  if (v.startsWith("COMPL")) return { type: "complimentary", didNotArrive: false, issue: null };
  if (v.includes("VOUCHER")) return { type: "gift_voucher", didNotArrive: false, issue: null };
  if (/(DINT|DIDNT|DIDN'T|DID NOT|NOT)\s*(COME|CAME|ARRIVE)|NO\s*SHOW|CANCEL/.test(v)) return { type: "unknown", didNotArrive: true, issue: null };
  return { type: "unknown", didNotArrive: false, issue: `paid/complimentary says "${clean(raw)}"` };
}

/** Name reduced for comparing: no title, no punctuation. */
export function nameKey(name: string): string {
  return clean(name)
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t && !["mr", "mrs", "ms", "miss", "dr", "smt", "shri", "sri", "master"].includes(t))
    .join(" ");
}

/** "M"/"F" when the name's title says so. */
export function genderFromTitle(name: string): "male" | "female" | null {
  const t = clean(name).toLowerCase().match(/^(mr|mrs|ms|miss|smt)\b/)?.[1];
  return t === "mr" ? "male" : t ? "female" : null;
}

/** One tab's rows → drafts. Rows with no guest name are the sheet's empty template rows. */
export function draftsFromRows(rows: SheetRow[], tab: "stay" | "paid"): VisitDraft[] {
  const named = rows.filter((r) => clean(r.name));
  const dates = resolveDates(named);
  return named.map((r, i): VisitDraft => {
    const nationality = normalizeNationality(r.nationality);
    const phone = normalizeSheetPhone(r.phone, nationality);
    const email = normalizeEmail(r.email);
    const payment = paymentFrom(r.payment);
    const { nights, dayVisit } = parseNights(r.nights);
    const occupancy = normalizeOccupancy(r.occupancy);
    const ageNumber = /^\d{1,3}$/.test(clean(r.age)) ? Number(clean(r.age)) : null;
    const age = ageNumber !== null && ageNumber >= 1 && ageNumber <= 110 ? ageNumber : null;
    const details: Record<string, string> = {};
    for (const [label, value] of [
      ["Reference", r.reference],
      ["Comments", r.comments],
      ["Location they are from", r.location],
      ["Potential to retarget", r.retarget],
      ["Been to other properties", r.otherProperties],
    ] as const) {
      if (clean(value)) details[label] = clean(value);
    }
    const issues = [...dates[i].issues, ...[phone.issue, email.issue, payment.issue].filter((x): x is string => !!x)];
    if (clean(r.age) && age === null) issues.push(`age "${clean(r.age)}" is not usable`);
    return {
      sourceKey: "",
      staySheetRow: tab === "stay" ? r.row : null,
      paidSheetRow: tab === "paid" ? r.row : null,
      arrivalDate: dates[i].arrivalDate,
      departureDate: dates[i].departureDate,
      nights,
      dayVisit: dayVisit || occupancy === "day_tour",
      didNotArrive: payment.didNotArrive,
      guestName: clean(r.name),
      phone: phone.phone,
      email: email.email,
      nationality,
      occupancy,
      partyKey: r.partyKey ?? null,
      paymentType: payment.type,
      age,
      details,
      issues,
    };
  });
}

/**
 * Put the PAID STAY tab together with the STAY tab: a visit listed on both is
 * ONE visit. STAY is the fuller tab, so its values stand, gaps are filled from
 * PAID STAY, and every disagreement is recorded.
 */
export function mergeTabs(stay: VisitDraft[], paid: VisitDraft[]): VisitDraft[] {
  const out = stay.map((d) => ({ ...d, issues: [...d.issues] }));
  const taken = new Set<number>();
  const daysApart = (a: string | null, b: string | null) => (a && b ? Math.abs(dayTime(a) - dayTime(b)) / DAY_MS : Infinity);
  const sameName = (a: VisitDraft, b: VisitDraft) => nameKey(a.guestName) === nameKey(b.guestName);
  const firstWord = (d: VisitDraft) => nameKey(d.guestName).split(" ")[0];

  // Strictest first, so a loose match cannot take a row an exact one needs.
  const passes: ((s: VisitDraft, p: VisitDraft) => boolean)[] = [
    (s, p) => sameName(s, p) && daysApart(s.arrivalDate, p.arrivalDate) === 0,
    (s, p) => sameName(s, p) && daysApart(s.arrivalDate, p.arrivalDate) <= 3,
    (s, p) => !!p.phone && s.phone === p.phone && firstWord(s) === firstWord(p) && daysApart(s.arrivalDate, p.arrivalDate) <= 3,
  ];
  let pending = [...paid];
  for (const matches of passes) {
    const left: VisitDraft[] = [];
    for (const p of pending) {
      const at = out.findIndex((s, i) => !taken.has(i) && s.staySheetRow !== null && matches(s, p));
      if (at < 0) {
        left.push(p);
        continue;
      }
      taken.add(at);
      const s = out[at];
      s.paidSheetRow = p.paidSheetRow;
      if (s.arrivalDate !== p.arrivalDate && p.arrivalDate) s.issues.push(`PAID STAY tab has arrival ${shortDate(p.arrivalDate)}`);
      else if (s.departureDate && p.departureDate && s.departureDate !== p.departureDate) s.issues.push(`PAID STAY tab has departure ${shortDate(p.departureDate)}`);
      if (s.phone && p.phone && s.phone !== p.phone) s.issues.push(`PAID STAY tab has phone ${p.phone}`);
      if (s.email && p.email && s.email !== p.email) s.issues.push(`PAID STAY tab has email ${p.email}`);
      if (p.paymentType !== "unknown" && s.paymentType !== "unknown" && s.paymentType !== p.paymentType) {
        s.issues.push(`PAID STAY tab says ${p.paymentType.replace("_", " ")}, STAY tab says ${s.paymentType.replace("_", " ")}`);
      }
      if (s.paymentType === "unknown" && !s.didNotArrive) s.paymentType = p.paymentType;
      if (s.paymentType === "complimentary") s.issues.push("listed on the PAID STAY tab but marked complimentary");
      s.phone ??= p.phone;
      s.email ??= p.email;
      s.occupancy ??= p.occupancy;
      s.nights ??= p.nights;
    }
    pending = left;
  }
  for (const p of pending) out.push({ ...p, issues: [...p.issues, "only on the PAID STAY tab"] });
  return assignSourceKeys(out);
}

/** A key from what identifies a visit, so rows moving on the sheet do not duplicate it. */
export function assignSourceKeys(drafts: VisitDraft[]): VisitDraft[] {
  const seen = new Map<string, number>();
  return drafts.map((d) => {
    const base = `visit:${d.arrivalDate ?? "undated"}:${nameKey(d.guestName) || d.guestName.toLowerCase()}:${d.phone ?? ""}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const issues = n > 1 ? [...d.issues, "the sheet lists this person more than once for this arrival date"] : d.issues;
    return { ...d, sourceKey: n > 1 ? `${base}#${n}` : base, issues };
  });
}
