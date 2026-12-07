/**
 * Reading a spreadsheet of past stays — who stayed in which room, with whom,
 * and when — into rows the stay recorder can take. Pure: the script
 * (scripts/import-past-stays.ts) does the file and database work, this does the
 * reading, so what a sheet is allowed to look like is testable.
 *
 * The front desk's sheet is kept by hand and has gaps, so this is forgiving
 * about headers and date formats and strict about what it cannot be sure of:
 * a row it cannot read is reported with its line number, never guessed at.
 */
import { DEFAULT_CHECK_TIME } from "./stay-billing";
import { normalizeStayPhone } from "./stay-people";

export interface PastStayRow {
  /** 1-based line in the sheet, counting the header as line 1 — what a person
   *  looking at the sheet would call it. */
  line: number;
  guestName: string;
  phone: string | null;
  email: string | null;
  roomCode: string;
  checkInDate: string;
  checkInTime: string;
  checkOutDate: string;
  checkOutTime: string;
  occupancy: "single" | "double";
  companionName: string | null;
  companionPhone: string | null;
  note: string | null;
}

export interface RowProblem {
  line: number;
  problem: string;
}

export interface ParsedSheet {
  rows: PastStayRow[];
  problems: RowProblem[];
  /** Header names found that mean nothing to the importer (shown, not fatal). */
  ignoredColumns: string[];
}

/** "Guest Name", "guest_name" and "GUEST NAME" are one column. */
function headerKey(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, "");
}

const COLUMN_ALIASES: Record<string, string[]> = {
  guestName: ["guest", "guestname", "name", "client", "clientname", "patient", "patientname", "fullname"],
  phone: ["phone", "phonenumber", "mobile", "mobilenumber", "contact", "contactnumber", "whatsapp"],
  email: ["email", "emailid", "emailaddress", "mail"],
  roomCode: ["room", "roomno", "roomnumber", "roomcode", "roomnum"],
  checkInDate: ["checkin", "checkindate", "arrival", "arrivaldate", "datein", "indate", "from", "fromdate", "startdate", "admission"],
  checkOutDate: ["checkout", "checkoutdate", "departure", "departuredate", "dateout", "outdate", "to", "todate", "enddate", "discharge"],
  checkInTime: ["checkintime", "arrivaltime", "timein", "intime"],
  checkOutTime: ["checkouttime", "departuretime", "timeout", "outtime"],
  companionName: ["companion", "companionname", "secondguest", "secondguestname", "with", "stayingwith", "sharedwith", "partner"],
  companionPhone: ["companionphone", "secondguestphone", "companionmobile", "secondguestmobile", "withphone"],
  occupancy: ["occupancy", "type", "singledouble"],
  note: ["note", "notes", "remarks", "remark", "comments", "comment", "details"],
};

const COLUMN_BY_ALIAS = new Map<string, string>();
for (const [col, aliases] of Object.entries(COLUMN_ALIASES)) for (const a of aliases) if (!COLUMN_BY_ALIAS.has(a)) COLUMN_BY_ALIAS.set(a, col);
// A "Sharing" column is ambiguous (a name, or a single/double marker): it is
// not an alias for either, and is read by its value in parsePastStayRows.

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

function validYmd(y: number, m: number, d: number): string | null {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * A date as yyyy-mm-dd, or null when it can't be read with confidence.
 * Accepts ISO, day-first numeric (23/10/2026, 23-10-26, 23.10.2026 — this is an
 * Indian sheet), "23 Oct 2026", a JS Date (what xlsx gives for a date cell, read
 * as a UTC calendar date), and an Excel serial number.
 */
export function parseSheetDate(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : validYmd(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
  }
  if (typeof value === "number") {
    // Excel serial days since 1899-12-30.
    if (value < 36526 || value > 73415) return null; // 2000-01-01 .. 2100-12-31
    const dt = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86_400_000);
    return validYmd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }
  const s = String(value).trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (m) return validYmd(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2}|\d{4})$/.exec(s);
  if (m) return validYmd(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  m = /^(\d{1,2})(?:st|nd|rd|th)?[\s\-/]+([A-Za-z]{3,9})[\s\-/,]+(\d{2}|\d{4})$/.exec(s);
  if (m && MONTHS[m[2].toLowerCase()]) {
    return validYmd(m[3].length === 2 ? 2000 + +m[3] : +m[3], MONTHS[m[2].toLowerCase()], +m[1]);
  }
  if (/^\d{5}$/.test(s)) return parseSheetDate(Number(s));
  return null;
}

/** "9", "9:30", "09:30", "9 am", "2:15 pm", an Excel time fraction → "HH:MM". */
export function parseSheetTime(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : `${String(value.getUTCHours()).padStart(2, "0")}:${String(value.getUTCMinutes()).padStart(2, "0")}`;
  }
  if (typeof value === "number") {
    if (value < 0 || value >= 1) return null;
    const mins = Math.round(value * 24 * 60);
    return `${String(Math.floor(mins / 60) % 24).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
  }
  const m = /^(\d{1,2})(?::(\d{2}))?\s*([ap]m)?$/i.exec(String(value).trim());
  if (!m) return null;
  let h = +m[1];
  const min = m[2] ? +m[2] : 0;
  if (min > 59) return null;
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (m[3].toLowerCase() === "pm" ? 12 : 0);
  }
  if (h > 23) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/** "b5", "Room B5", " B-5 " → "B5". Null when it isn't one of the known rooms. */
export function normalizeRoomCode(raw: unknown, known: ReadonlySet<string>): string | null {
  const s = String(raw ?? "")
    .toUpperCase()
    .replace(/ROOM|NO\.?|#/g, "")
    .replace(/[\s\-_.]/g, "");
  return known.has(s) ? s : null;
}

const text = (v: unknown): string => (v == null ? "" : String(v).trim());

/**
 * Turns the sheet's rows (header names → cell values, as sheet_to_json gives
 * them) into stays to record. `knownRooms` is every room code in the house.
 */
export function parsePastStayRows(
  sheetRows: Record<string, unknown>[],
  knownRooms: ReadonlySet<string>,
  opts: { today?: string } = {},
): ParsedSheet {
  const rows: PastStayRow[] = [];
  const problems: RowProblem[] = [];
  const ignored = new Set<string>();
  const today = opts.today ?? new Date().toISOString().slice(0, 10);

  sheetRows.forEach((raw, i) => {
    const line = i + 2; // header is line 1
    const cells: Record<string, unknown> = {};
    let sharingValue: string | null = null;
    for (const [header, value] of Object.entries(raw)) {
      const key = headerKey(header);
      if (key === "sharing" || key === "sharingwith") sharingValue = text(value);
      const col = COLUMN_BY_ALIAS.get(key);
      if (!col) {
        const known = key === "sharing" || key === "sharingwith" || key === "sno" || key === "slno" || key === "srno" || key === "no";
        if (key && !known) ignored.add(header);
        continue;
      }
      if (cells[col] === undefined || text(cells[col]) === "") cells[col] = value;
    }
    // A wholly empty row (spreadsheets are full of them) is not a problem.
    if (Object.values(raw).every((v) => text(v) === "")) return;

    const issues: string[] = [];
    const guestName = text(cells.guestName);
    if (!guestName) issues.push("no guest name");

    const roomCode = normalizeRoomCode(cells.roomCode, knownRooms);
    if (!text(cells.roomCode)) issues.push("no room");
    else if (!roomCode) issues.push(`unknown room "${text(cells.roomCode)}"`);

    const checkInDate = parseSheetDate(cells.checkInDate);
    const checkOutDate = parseSheetDate(cells.checkOutDate);
    if (!text(cells.checkInDate)) issues.push("no check-in date");
    else if (!checkInDate) issues.push(`can't read check-in date "${text(cells.checkInDate)}"`);
    if (!text(cells.checkOutDate)) issues.push("no check-out date");
    else if (!checkOutDate) issues.push(`can't read check-out date "${text(cells.checkOutDate)}"`);
    if (checkInDate && checkOutDate) {
      if (checkOutDate <= checkInDate) issues.push("check-out is not after check-in");
      else if (checkOutDate > today) issues.push("check-out is in the future — this is for past stays only");
    }

    const phoneRaw = text(cells.phone);
    const phone = phoneRaw ? normalizeStayPhone(phoneRaw) : null;
    if (phoneRaw && !phone) issues.push(`can't read phone "${phoneRaw}"`);
    const companionPhoneRaw = text(cells.companionPhone);
    const companionPhone = companionPhoneRaw ? normalizeStayPhone(companionPhoneRaw) : null;
    if (companionPhoneRaw && !companionPhone) issues.push(`can't read second guest's phone "${companionPhoneRaw}"`);

    const inTimeRaw = text(cells.checkInTime);
    const outTimeRaw = text(cells.checkOutTime);
    const checkInTime = inTimeRaw ? parseSheetTime(cells.checkInTime) : DEFAULT_CHECK_TIME;
    const checkOutTime = outTimeRaw ? parseSheetTime(cells.checkOutTime) : checkInTime ?? DEFAULT_CHECK_TIME;
    if (inTimeRaw && !checkInTime) issues.push(`can't read check-in time "${inTimeRaw}"`);
    if (outTimeRaw && !checkOutTime) issues.push(`can't read check-out time "${outTimeRaw}"`);

    // "Sharing" may hold single/double or a name; occupancy follows the companion.
    let companionName = text(cells.companionName);
    let occupancyText = text(cells.occupancy).toLowerCase();
    if (sharingValue && !companionName && !/^(single|double|s|d|1|2)$/i.test(sharingValue) && !/^(no|none|nil|na|n\/a|-)$/i.test(sharingValue)) {
      companionName = sharingValue;
    } else if (sharingValue && !occupancyText) {
      occupancyText = sharingValue.toLowerCase();
    }
    if (/^(no|none|nil|na|n\/a|-)$/i.test(companionName)) companionName = "";
    const occupancy: "single" | "double" =
      companionName || /^(double|d|2)$/.test(occupancyText) ? "double" : "single";

    if (issues.length) {
      problems.push({ line, problem: issues.join("; ") });
      return;
    }
    rows.push({
      line,
      guestName,
      phone,
      email: text(cells.email).toLowerCase() || null,
      roomCode: roomCode!,
      checkInDate: checkInDate!,
      checkInTime: checkInTime!,
      checkOutDate: checkOutDate!,
      checkOutTime: checkOutTime!,
      occupancy,
      companionName: companionName || null,
      companionPhone,
      note: text(cells.note) || null,
    });
  });

  return { rows, problems, ignoredColumns: [...ignored] };
}

/** Rows in one sheet that put two stays in one room at the same time. */
export function findFileOverlaps(rows: PastStayRow[]): RowProblem[] {
  const out: RowProblem[] = [];
  const byRoom = new Map<string, PastStayRow[]>();
  for (const r of rows) byRoom.set(r.roomCode, [...(byRoom.get(r.roomCode) ?? []), r]);
  for (const [room, list] of byRoom) {
    const sorted = [...list].sort((a, b) => (a.checkInDate + a.checkInTime).localeCompare(b.checkInDate + b.checkInTime));
    // Compare with whichever earlier stay runs longest, not just the one before:
    // a long stay can still be going when two shorter ones have come and gone.
    let latest: PastStayRow | null = null;
    for (const cur of sorted) {
      // Back to back is fine (out at 09:00, in at 09:00); sharing a night is not.
      if (latest && `${cur.checkInDate} ${cur.checkInTime}` < `${latest.checkOutDate} ${latest.checkOutTime}`) {
        out.push({
          line: cur.line,
          problem: `room ${room} overlaps line ${latest.line} (${latest.guestName}, ${latest.checkInDate} to ${latest.checkOutDate})`,
        });
      }
      if (!latest || `${cur.checkOutDate} ${cur.checkOutTime}` > `${latest.checkOutDate} ${latest.checkOutTime}`) latest = cur;
    }
  }
  return out;
}

/** The same stay written twice in a sheet: same guest, room and check-in date. */
export function findFileDuplicates(rows: PastStayRow[]): RowProblem[] {
  const seen = new Map<string, PastStayRow>();
  const out: RowProblem[] = [];
  for (const r of rows) {
    const key = `${r.guestName.toLowerCase().replace(/\s+/g, " ")}|${r.roomCode}|${r.checkInDate}`;
    const first = seen.get(key);
    if (first) out.push({ line: r.line, problem: `same stay as line ${first.line} (${r.guestName}, room ${r.roomCode}, ${r.checkInDate})` });
    else seen.set(key, r);
  }
  return out;
}
