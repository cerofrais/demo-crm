import * as XLSX from "xlsx";

/**
 * Reading a TeamOffice spreadsheet into plain text grids.
 *
 * TeamOffice hands us two flavours: the roster exports are modern .xlsx, and
 * the portal's report downloads are legacy binary .xls (the "Excel" button
 * under Reports). One reader covers both. Cells come back as the text the
 * sheet displays, so the leading zeros on an employee code like "0042" survive.
 */

/** One worksheet as rows of cells (a missing cell is ""), header row included. */
export type Grid = string[][];

export function readWorkbook(bytes: Uint8Array): Grid[] {
  const wb = XLSX.read(bytes, { type: "array", cellDates: false });
  return wb.SheetNames.map((name) =>
    XLSX.utils
      .sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: false, defval: "", blankrows: true })
      .map((row) => row.map((cell) => String(cell ?? ""))),
  );
}
