import { parse } from "node-html-parser";
import { logger } from "../logger";
import { teamOfficeCredentials, teamOfficeConfig, type TeamOfficeCredentials } from "./config";
import { TeamOfficeError, TeamOfficeNotConfiguredError } from "./teamoffice-client";

/**
 * The TeamOffice web portal (www.etimeoffice.com), driven the way a browser
 * drives it.
 *
 * Why this exists alongside teamoffice-client.ts: the REST API needs a
 * separately provisioned API account, and without one the portal is the only
 * way in. Everything below is what the portal's own pages do, nothing more —
 * so it needs no headless browser. The login is an ordinary form post (three
 * fields and an antiforgery token) and every page the dashboard links to is
 * server-rendered HTML, which a normal HTTP client reads fine. Leaving
 * Chromium out keeps the app image small and the hourly job fast and cheap.
 *
 * READ-ONLY, deliberately. The portal also has write screens (manual
 * punches, ignoring or re-using a punch, salary, leave approval). Nothing
 * here requests one of them; this integration mirrors the record their
 * payroll runs from and must never be able to alter it.
 *
 * The portal's session lasts about ten minutes, so there is no long-lived
 * session to keep. One sync logs in once, reads everything it needs, and
 * drops the cookies.
 */

const ORIGIN = "https://www.etimeoffice.com";

/** A minimal cookie jar. Enough for one login and a handful of GETs. */
class CookieJar {
  private cookies = new Map<string, string>();

  absorb(res: Response): void {
    // getSetCookie() keeps each Set-Cookie header separate; the older
    // headers.get("set-cookie") joins them with commas, which corrupts any
    // cookie whose Expires date contains one.
    for (const line of res.headers.getSetCookie?.() ?? []) {
      const [pair] = line.split(";");
      const eq = pair.indexOf("=");
      if (eq < 1) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      // A cleared cookie arrives as an empty value; drop it.
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
  }

  header(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  has(name: string): boolean {
    return this.cookies.has(name);
  }
}

const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 tre-crm-attendance-sync";

export class PortalSession {
  private readonly jar = new CookieJar();

  private async send(path: string, init: RequestInit & { headers?: Record<string, string> } = {}): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), teamOfficeConfig.requestTimeoutMs);
    try {
      const res = await fetch(new URL(path, ORIGIN), {
        ...init,
        // Manual, so a login redirect can be READ as the success signal
        // rather than followed — see login().
        redirect: "manual",
        signal: controller.signal,
        cache: "no-store",
        headers: {
          "User-Agent": UA,
          Cookie: this.jar.header(),
          ...(init.headers ?? {}),
        },
      });
      this.jar.absorb(res);
      return res;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Follow redirects ourselves so each hop's cookies are absorbed. Capped:
   * a redirect loop (which is how an expired session presents) must fail,
   * not spin.
   */
  private async getFollowing(path: string, limit = 5): Promise<Response> {
    let url = path;
    for (let hop = 0; hop <= limit; hop++) {
      const res = await this.send(url);
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) return res;
        url = new URL(loc, ORIGIN).pathname + new URL(loc, ORIGIN).search;
        continue;
      }
      return res;
    }
    throw new TeamOfficeError("portal: too many redirects (session expired?)");
  }

  /**
   * Sign in.
   *
   * Success is a redirect away from the login page, plus the access_token
   * cookie. A failed login does NOT return an error status — it re-renders
   * the form with a message and HTTP 200 — so the only reliable signals are
   * the redirect and the cookie, never the status code.
   */
  async login(creds: TeamOfficeCredentials): Promise<void> {
    const form = await this.getFollowing("/Login/loginCheck");
    if (!form.ok) throw new TeamOfficeError(`portal: login page returned HTTP ${form.status}`);
    const html = await form.text();
    const token = parse(html).querySelector('input[name="__RequestVerificationToken"]')?.getAttribute("value");
    if (!token) throw new TeamOfficeError("portal: login page had no antiforgery token — has the page changed?");

    const body = new URLSearchParams({
      "loginModel.corporateId": creds.corporateId,
      "loginModel.userName": creds.username,
      "loginModel.password": creds.password,
      pageTital: "Login Page",
      __RequestVerificationToken: token,
    });
    const res = await this.send("/Login/loginCheck", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Referer: `${ORIGIN}/Login/loginCheck` },
      body,
    });

    const redirected = res.status >= 300 && res.status < 400;
    if (!redirected || !this.jar.has("access_token")) {
      // Deliberately says nothing about WHICH field was wrong: the portal does
      // not tell us either, and a message that guessed would send somebody
      // hunting for a typo that is not there.
      throw new TeamOfficeError(
        "portal: login was rejected — check TEAMOFFICE_CORPORATE_ID, TEAMOFFICE_API_USERNAME and TEAMOFFICE_API_PASSWORD",
        res.status,
        "Login/loginCheck",
      );
    }
    // Land on the dashboard so its per-session state exists before we call
    // the fragment endpoints that assume it.
    await this.getFollowing(new URL(res.headers.get("location")!, ORIGIN).pathname);
  }

  async getHtml(path: string): Promise<string> {
    const res = await this.getFollowing(path);
    if (!res.ok) throw new TeamOfficeError(`portal: ${path.slice(0, 40)} returned HTTP ${res.status}`, res.status);
    const text = await res.text();
    // An expired session redirects to the login form with a 200.
    if (/id="loginForm"/.test(text)) throw new TeamOfficeError("portal: session expired mid-sync");
    return text;
  }

  /**
   * A form post the way the portal's own jQuery sends it: an ordered list of
   * fields, so a repeated field goes out as `name[]=a&name[]=b` rather than
   * being collapsed. Used for the report endpoints, which take a list of
   * employee codes. `referer` is the page the request claims to come from.
   */
  async postPairs(path: string, pairs: Array<[string, string]>, referer: string): Promise<string> {
    const res = await this.send(path, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-Requested-With": "XMLHttpRequest",
        Referer: `${ORIGIN}${referer}`,
      },
      body: new URLSearchParams(pairs).toString(),
    });
    if (!res.ok) throw new TeamOfficeError(`portal: ${path} returned HTTP ${res.status}`, res.status, path);
    return res.text();
  }

  async postForm(path: string, fields: Record<string, string>): Promise<string> {
    const res = await this.send(path, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-Requested-With": "XMLHttpRequest",
        Referer: `${ORIGIN}/Dashboard/Details`,
      },
      body: new URLSearchParams(fields),
    });
    if (!res.ok) throw new TeamOfficeError(`portal: ${path} returned HTTP ${res.status}`, res.status, path);
    return res.text();
  }
}

// ---------------------------------------------------------------------------
// The dashboard snapshot
// ---------------------------------------------------------------------------

/** The eight lists the dashboard offers, by the label on the card. */
export type DashboardList =
  | "active"
  | "present"
  | "late"
  | "absent"
  | "deactive"
  | "weekOff"
  | "selfie"
  | "leave";

// ORDER MATTERS: "DeActive Emp." contains the text "Active Emp.", so the
// deactive card has to be tried first or every leaver is counted as active.
const CARD_LABELS: Array<[DashboardList, RegExp]> = [
  ["deactive", /de\s*-?active\s*emp/i],
  ["active", /active\s*emp/i],
  ["present", /present\s*emp/i],
  ["late", /late\s*arrival/i],
  ["absent", /absent\s*emp/i],
  ["weekOff", /week\s*off/i],
  ["selfie", /selfie\s*punch/i],
  ["leave", /leave\s*emp/i],
];

export interface PortalRow {
  empCode: string;
  name: string;
  department: string | null;
  inTime: string | null;
  outTime: string | null;
}

export interface DashboardSnapshot {
  /** The date the portal's "today" refers to, in IST, as yyyy-mm-dd. */
  date: string;
  lists: Record<DashboardList, PortalRow[]>;
  /** The count printed on each card, kept separately from lists[x].length so a
   *  truncated or unparseable drill-down is detectable by comparing the two. */
  counts: Record<DashboardList, number>;
}

/** "--:--" and blanks are the portal's way of saying "no punch". */
function clock(v: string | undefined): string | null {
  const s = (v ?? "").trim();
  return !s || s === "--:--" ? null : s;
}

/**
 * Parse one drill-down page into rows. Columns are found by header text, not
 * position, because the Present and Late lists have In/Out columns the Active
 * and Absent lists do not.
 */
export function parseEmployeeTable(html: string): PortalRow[] {
  const root = parse(html);
  const table = root.querySelector("table");
  if (!table) return [];
  const headers = table.querySelectorAll("thead th, tr:first-child th").map((th) => th.text.trim().toLowerCase());
  const col = (re: RegExp) => headers.findIndex((h) => re.test(h));
  const iCode = col(/emp\s*code/);
  const iName = col(/^name/);
  const iDept = col(/department/);
  const iIn = col(/in\s*time/);
  const iOut = col(/out\s*time/);
  if (iCode < 0) return [];

  const rows: PortalRow[] = [];
  for (const tr of table.querySelectorAll("tbody tr")) {
    const cells = tr.querySelectorAll("td").map((td) => td.text.trim());
    const empCode = cells[iCode];
    if (!empCode) continue;
    rows.push({
      empCode,
      name: (iName >= 0 ? cells[iName] : "") || empCode,
      department: iDept >= 0 ? cells[iDept] || null : null,
      inTime: iIn >= 0 ? clock(cells[iIn]) : null,
      outTime: iOut >= 0 ? clock(cells[iOut]) : null,
    });
  }
  return rows;
}

/** The card labels and links out of the dashboard counts fragment. */
export function parseDashboardCards(html: string): Array<{ list: DashboardList; count: number; href: string }> {
  const out: Array<{ list: DashboardList; count: number; href: string }> = [];
  for (const card of parse(html).querySelectorAll(".card")) {
    const text = card.text.replace(/\s+/g, " ").trim();
    const href = card.querySelector("a")?.getAttribute("href");
    const match = CARD_LABELS.find(([, re]) => re.test(text));
    if (!match || !href) continue;
    // The Present card prints its number twice ("58 58 Present Emp."); the
    // first integer in the text is the one we want either way.
    const n = /\d+/.exec(text);
    out.push({ list: match[0], count: n ? parseInt(n[0], 10) : 0, href });
  }
  return out;
}

/** The IST calendar date, which is what the portal's "today" means. */
export function istDate(now: Date = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/**
 * Log in and read today's lists.
 *
 * Lists whose card shows zero are not fetched — the drill-down for an empty
 * list is just an empty table, and eight requests becomes four on an ordinary
 * day. A card whose list comes back SHORT of its printed count is logged,
 * because that is what a changed page looks like from the outside.
 */
export async function fetchDashboardSnapshot(): Promise<DashboardSnapshot> {
  const creds = teamOfficeCredentials();
  if (!creds) throw new TeamOfficeNotConfiguredError();

  const session = new PortalSession();
  await session.login(creds);

  const fragment = await session.postForm("/Dashboard/UpdatedashCountDiv", { com: "0", dept: "0" });
  const cards = parseDashboardCards(fragment);
  if (!cards.length) {
    throw new TeamOfficeError("portal: the dashboard returned no summary cards — has the page changed?");
  }

  const empty = (): Record<DashboardList, PortalRow[]> => ({
    active: [], present: [], late: [], absent: [], deactive: [], weekOff: [], selfie: [], leave: [],
  });
  const zero = (): Record<DashboardList, number> => ({
    active: 0, present: 0, late: 0, absent: 0, deactive: 0, weekOff: 0, selfie: 0, leave: 0,
  });
  const lists = empty();
  const counts = zero();

  for (const card of cards) {
    counts[card.list] = card.count;
    if (card.count === 0) continue;
    const rows = parseEmployeeTable(await session.getHtml(card.href));
    lists[card.list] = rows;
    if (rows.length !== card.count) {
      logger.warn(
        { list: card.list, shown: card.count, parsed: rows.length },
        "attendance portal: a list parsed to a different size than its card claims",
      );
    }
  }

  return { date: istDate(), lists, counts };
}
