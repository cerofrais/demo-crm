import { logger } from "../logger";
import {
  basicAuthHeader,
  teamOfficeConfig,
  teamOfficeCredentials,
  type TeamOfficeCredentials,
} from "./config";

/**
 * HTTP client for api.etimeoffice.com.
 *
 * Why this and not the web portal, which is the other way in: the portal's
 * report pages are not a data interface. Their routes carry a per-session
 * encrypted token, every form posts an antiforgery token read from the page,
 * and the report endpoint answers {fileName, _dataStr, error} having
 * GENERATED A PDF. The one clean JSON response in the whole portal is the
 * dashboard's bar graph, which returns a bare array of daily counts and
 * nothing to join them to. Driving that hourly from a server would mean
 * logging in as a human, scraping HTML fragments and parsing generated PDFs,
 * and it would break the first time they restyle a page.
 *
 * The REST API returns JSON per employee per day, which is the grain we
 * store. It authenticates with HTTP Basic in their own dialect — see
 * basicAuthHeader.
 *
 * Nothing here writes to TeamOffice. Every call is a read: this integration
 * mirrors their data and must never be able to alter the record their payroll
 * is run from.
 */

export class TeamOfficeError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly endpoint?: string,
  ) {
    super(message);
    this.name = "TeamOfficeError";
  }
}

/** Thrown when the deployment has no API credentials at all. Distinct from a
 *  request failure so the caller can say "not configured" rather than
 *  "TeamOffice is down". */
export class TeamOfficeNotConfiguredError extends TeamOfficeError {
  constructor() {
    super("TeamOffice API credentials are not set (TEAMOFFICE_* in .env)");
    this.name = "TeamOfficeNotConfiguredError";
  }
}

/** dd/MM/yyyy — the only date format their API accepts. */
export function toApiDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

/**
 * Pull a value out of an upstream record by any of several field names.
 *
 * Their JSON keys are not stable across endpoints — the same punch-in time is
 * INTime, InTime and In_Time depending on which report you ask for, and the
 * casing changes between their own API versions. Matching case-insensitively
 * on a list of aliases costs nothing and turns "they renamed a field" from a
 * silent column of nulls into a non-event.
 */
export function pick(row: Record<string, unknown>, ...names: string[]): string | null {
  const lower = new Map(Object.entries(row).map(([k, v]) => [k.toLowerCase().replace(/[_\s]/g, ""), v]));
  for (const name of names) {
    const v = lower.get(name.toLowerCase().replace(/[_\s]/g, ""));
    if (v == null) continue;
    const s = String(v).trim();
    if (s && s !== "null") return s;
  }
  return null;
}

/** "08:57" / "8:57 AM" / "0857" → minutes past midnight. Null when absent or
 *  when the value is one of their blank markers. */
export function parseClock(raw: string | null): number | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s || s === "--:--" || s === "00:00" || s === "0") return null;
  const ampm = /(a|p)\.?m\.?$/i.exec(s);
  const digits = s.replace(/[^0-9:]/g, "");
  let h: number, m: number;
  if (digits.includes(":")) {
    const [hh, mm] = digits.split(":");
    h = parseInt(hh, 10);
    m = parseInt(mm ?? "0", 10);
  } else if (digits.length === 4) {
    h = parseInt(digits.slice(0, 2), 10);
    m = parseInt(digits.slice(2), 10);
  } else return null;
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  if (ampm) {
    const pm = ampm[1].toLowerCase() === "p";
    if (pm && h < 12) h += 12;
    if (!pm && h === 12) h = 0;
  }
  if (h > 23 || m > 59) return null;
  return h * 60 + m;
}

/**
 * "9:42", "09:42", "582" (minutes) or "9.7" (hours) → minutes.
 *
 * Their duration fields are inconsistent in exactly this way between the
 * daily and the periodic report, and a bare number is ambiguous. Treated as
 * minutes when it has no separator, because that is what their API documents;
 * a decimal point means hours, which is what their Excel exports produce.
 */
export function parseDuration(raw: string | null): number | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s || s === "--:--") return null;
  if (s.includes(":")) {
    const [hh, mm] = s.split(":");
    const h = parseInt(hh, 10);
    const m = parseInt(mm ?? "0", 10);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
    return h * 60 + m;
  }
  if (s.includes(".")) {
    const hours = parseFloat(s);
    return Number.isFinite(hours) ? Math.round(hours * 60) : null;
  }
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? n : null;
}

async function request<T>(
  endpoint: string,
  params: Record<string, string>,
  creds: TeamOfficeCredentials,
): Promise<T> {
  const url = new URL(`/api/${endpoint}`, teamOfficeConfig.baseUrl);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  let lastError: unknown = null;
  for (let attempt = 0; attempt <= teamOfficeConfig.retries; attempt++) {
    if (attempt > 0) {
      // Doubling backoff. Their API is slow rather than flaky, so the point
      // of a retry here is to ride out a timeout, not to hammer it.
      await new Promise((r) => setTimeout(r, teamOfficeConfig.retryBackoffMs * 2 ** (attempt - 1)));
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), teamOfficeConfig.requestTimeoutMs);
    try {
      const res = await fetch(url, {
        headers: { Authorization: basicAuthHeader(creds), Accept: "application/json" },
        signal: controller.signal,
        cache: "no-store",
      });
      clearTimeout(timer);
      if (!res.ok) {
        // 404 from this API means "we did not accept your credentials" far
        // more often than it means "no such endpoint" — it routes after
        // authenticating. Saying so here saves the next person an hour of
        // checking a URL that was right all along.
        const hint =
          res.status === 404
            ? " — this API answers 404 for bad credentials as well as a bad path; check TEAMOFFICE_CORPORATE_ID / USERNAME / PASSWORD"
            : "";
        throw new TeamOfficeError(`${endpoint} returned HTTP ${res.status}${hint}`, res.status, endpoint);
      }
      const text = await res.text();
      if (!text.trim()) throw new TeamOfficeError(`${endpoint} returned an empty body`, res.status, endpoint);
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new TeamOfficeError(
          `${endpoint} returned a non-JSON body (first 120 chars: ${text.slice(0, 120)})`,
          res.status,
          endpoint,
        );
      }
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      const last = attempt === teamOfficeConfig.retries;
      logger.warn({ endpoint, attempt, last, err }, "teamoffice: request failed");
      if (last) break;
    }
  }
  throw lastError instanceof TeamOfficeError
    ? lastError
    : new TeamOfficeError(`${endpoint} failed: ${(lastError as Error)?.message ?? "unknown error"}`, undefined, endpoint);
}

/**
 * Their responses are either a bare array or an object wrapping one under a
 * key that varies by endpoint (InOutPunchData, EmployeeData, Data…). Both
 * shapes are normalised to an array here so callers never branch on it.
 */
export function rowsOf(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) return payload as Record<string, unknown>[];
  if (payload && typeof payload === "object") {
    const obj = payload as Record<string, unknown>;
    // An explicit error field is how they report a bad request on a 200.
    const err = obj.Error ?? obj.error;
    if (typeof err === "string" && err.trim()) throw new TeamOfficeError(err.trim());
    for (const v of Object.values(obj)) {
      if (Array.isArray(v)) return v as Record<string, unknown>[];
    }
  }
  return [];
}

export interface RawEmployee {
  empCode: string;
  name: string;
  active: boolean;
  department: string | null;
  designation: string | null;
  company: string | null;
  mobile: string | null;
  email: string | null;
  raw: Record<string, unknown>;
}

export interface RawDay {
  empCode: string;
  date: string; // as received
  status: string | null;
  inTime: string | null;
  outTime: string | null;
  workedMinutes: number | null;
  lateMinutes: number | null;
  earlyOutMinutes: number | null;
  overtimeMinutes: number | null;
  raw: Record<string, unknown>;
}

export function mapEmployee(row: Record<string, unknown>): RawEmployee | null {
  const empCode = pick(row, "Empcode", "EmpCode", "EmployeeCode", "Emp_Code");
  if (!empCode) return null;
  const activeRaw = pick(row, "ActiveStatus", "Status", "Active");
  return {
    empCode,
    name: pick(row, "Name", "EmpName", "EmployeeName") ?? empCode,
    // Their exports say "Active"/"De Active"; the API says "T"/"F". Anything
    // that is not clearly inactive is treated as active, so a new spelling
    // leaves somebody on the roster rather than silently removing them.
    active: !/^(de ?active|f|false|inactive|0|n|no)$/i.test(activeRaw ?? ""),
    department: pick(row, "DeptName", "Department", "Dept"),
    designation: pick(row, "DesgName", "Designation", "Desg"),
    company: pick(row, "CompName", "Company", "Comp"),
    mobile: pick(row, "Mobile", "MobileNo", "Phone"),
    email: pick(row, "Email", "EmailId"),
    raw: row,
  };
}

export function mapDay(row: Record<string, unknown>): RawDay | null {
  const empCode = pick(row, "Empcode", "EmpCode", "EmployeeCode");
  const date = pick(row, "DateString", "AttDate", "Date", "PunchDate");
  if (!empCode || !date) return null;
  return {
    empCode,
    date,
    status: pick(row, "Status", "AttStatus", "DayStatus"),
    inTime: pick(row, "INTime", "InTime", "In", "FirstIn"),
    outTime: pick(row, "OUTTime", "OutTime", "Out", "LastOut"),
    workedMinutes: parseDuration(pick(row, "WorkTime", "WorkingHours", "Duration", "HoursWorked")),
    lateMinutes: parseDuration(pick(row, "LateBy", "LateIn", "LateArrival")),
    earlyOutMinutes: parseDuration(pick(row, "EarlyBy", "EarlyOut", "EarlyGoing")),
    overtimeMinutes: parseDuration(pick(row, "OTDuration", "OverTime", "OT")),
    raw: row,
  };
}

/** The roster. `Empcode=ALL` is their wildcard. */
export async function fetchEmployees(): Promise<RawEmployee[]> {
  const creds = teamOfficeCredentials();
  if (!creds) throw new TeamOfficeNotConfiguredError();
  const payload = await request<unknown>("EmployeeData", { Empcode: "ALL" }, creds);
  return rowsOf(payload).map(mapEmployee).filter((e): e is RawEmployee => e !== null);
}

/** Per-employee, per-day attendance across an inclusive date range. */
export async function fetchDays(from: Date, to: Date): Promise<RawDay[]> {
  const creds = teamOfficeCredentials();
  if (!creds) throw new TeamOfficeNotConfiguredError();
  const payload = await request<unknown>(
    "DownloadInOutPunchData",
    { Empcode: "ALL", FromDate: toApiDate(from), ToDate: toApiDate(to) },
    creds,
  );
  return rowsOf(payload).map(mapDay).filter((d): d is RawDay => d !== null);
}

/** A cheap call used by the settings screen to tell "not configured" from
 *  "configured but rejected" without running a whole sync. */
export async function checkConnection(): Promise<{ ok: boolean; detail: string }> {
  if (!teamOfficeCredentials()) {
    return { ok: false, detail: "No API credentials set — add TEAMOFFICE_* to .env" };
  }
  try {
    const employees = await fetchEmployees();
    return { ok: true, detail: `Connected — ${employees.length} employees on the roster` };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}
