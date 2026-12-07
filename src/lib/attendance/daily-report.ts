import { parse } from "node-html-parser";
import { TeamOfficeError } from "./teamoffice-client";
import { PortalSession } from "./portal-client";
import { readWorkbook, type Grid } from "./xlsx";

/**
 * The portal's Daily Performance report, which is where HISTORY comes from.
 *
 * The dashboard only describes today. The Daily Report page will produce, for
 * any one date and any set of employees, an Excel file with a row per person:
 * in, out, hours, status, remark. It is the same "Excel" download a person
 * would press under Reports ▸ Daily Report ▸ Daily Performance; we press it
 * for them and read the file instead of saving it. Read-only: it generates a
 * report and changes nothing in TeamOffice.
 *
 * Why this and not the Monthly Report (Month Datewise Performance), which was
 * used until 7 December 2026: for December it gave each person the NEXT
 * employee's punches (Aravind, a gardener, was shown with the doctors' 09:31
 * in). The Daily Performance report and the raw Daily IN/OUT report agree with
 * each other row for row and with everybody's shift; the monthly sheet agreed
 * with neither. See report-parse.ts.
 */

/** Daily Performance — one row per employee for one date. */
const REPORT_NAME = "DP";

export interface DailyReport {
  /** yyyy-mm-dd */
  date: string;
  fileName: string;
  sheets: Grid[];
}

/** yyyy-mm-dd → dd/mm/yyyy, the format the page's date picker sends. */
export function toPortalDate(ymd: string): string {
  const [y, m, d] = ymd.split("-");
  return `${d}/${m}/${y}`;
}

export async function fetchDailyReport(
  session: PortalSession,
  input: { date: string; empCodes: string[] },
): Promise<DailyReport> {
  if (!input.empCodes.length) throw new TeamOfficeError("portal: daily report needs at least one employee");

  const page = await session.getHtml("/DailyReport/Details");
  const token = parse(page).querySelector('input[name="__RequestVerificationToken"]')?.getAttribute("value");
  if (!token) throw new TeamOfficeError("portal: daily report page had no antiforgery token — has the page changed?");

  const pairs: Array<[string, string]> = [
    ...input.empCodes.map((c): [string, string] => ["_empList[]", c]),
    ["reportDate", toPortalDate(input.date)],
    ["reportName", REPORT_NAME],
    ["reportType", "EXCEL"],
    ["shortType", "By Department Wise"],
    ["__RequestVerificationToken", token],
  ];
  // The page's own download button posts here (the "1" is theirs).
  const raw = await session.postPairs("/DailyReport/DetailsWeb1", pairs, "/DailyReport/Details");

  let body: { error?: string; fileName?: string; _dataStr?: string };
  try {
    body = JSON.parse(raw);
  } catch {
    throw new TeamOfficeError("portal: daily report did not return JSON — has the page changed?");
  }
  if (body.error) throw new TeamOfficeError(`portal: daily report refused: ${String(body.error).slice(0, 120)}`);
  if (!body._dataStr || !body.fileName) throw new TeamOfficeError("portal: daily report came back without a file");

  const bytes = new Uint8Array(Buffer.from(body._dataStr, "base64"));
  return { date: input.date, fileName: body.fileName, sheets: readWorkbook(bytes) };
}
