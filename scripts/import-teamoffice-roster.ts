/**
 * =============================================================================
 * Load the org structure from TeamOffice's Excel export.
 *
 *   npx tsx scripts/import-teamoffice-roster.ts <EmployeeDetails.xlsx>           # dry run
 *   npx tsx scripts/import-teamoffice-roster.ts <EmployeeDetails.xlsx> --apply   # write
 *
 * TeamOffice's web lists carry a name and a department; the designation, the
 * shift, the weekly offs and the joining date exist only in their "Employee
 * Master" Excel download. This is the one-off that brings those across, so the
 * Attendance pages show real departments and designations from the first day
 * rather than waiting for the API.
 *
 * Sheets, by position (the export has no names worth trusting):
 *   1 company  2 department  3 designation  4 category  5 employees
 *
 * Idempotent, and ADDITIVE for the hourly sync: the sync only ever writes the
 * name and department, so re-running this later refreshes the rest without
 * being undone. Salary, leave and every other sheet are ignored by design.
 * =============================================================================
 */
import fs from "node:fs";
import { prisma } from "../src/lib/prisma";
import { parseApiDate } from "../src/lib/attendance/sync";
import { readWorkbook } from "../src/lib/attendance/xlsx";

const file = process.argv[2];
const APPLY = process.argv.includes("--apply");

type Row = Record<string, string>;

/** One worksheet as an array of header-keyed rows. */
function readSheets(path: string): Row[][] {
  return readWorkbook(new Uint8Array(fs.readFileSync(path))).map((grid) => {
    const [head, ...body] = grid;
    if (!head) return [];
    return body.map((r) => Object.fromEntries(head.map((h, i) => [h ?? "", (r[i] ?? "").trim()])));
  });
}

/** An Excel date arrives either as dd/mm/yyyy text or as a serial number. */
function toDate(raw: string | undefined): Date | null {
  if (!raw) return null;
  if (/^\d+(\.\d+)?$/.test(raw)) {
    const serial = parseFloat(raw);
    return serial > 1 ? new Date(Date.UTC(1899, 11, 30) + Math.round(serial) * 86_400_000) : null;
  }
  return parseApiDate(raw);
}

async function main() {
  if (!file || file.startsWith("--")) {
    console.error("usage: npx tsx scripts/import-teamoffice-roster.ts <EmployeeDetails.xlsx> [--apply]");
    process.exit(2);
  }
  console.log(APPLY ? "\nAPPLYING changes\n" : "\nDRY RUN — nothing will be written\n");

  const [companies, departments, designations, categories, employees] = readSheets(file);
  if (!employees?.length) throw new Error("No employee sheet found — is this the Employee Master export?");

  const catName = new Map(categories?.map((c) => [c.CatID, c.CatName]) ?? []);
  console.log(`companies ${companies?.length ?? 0}, departments ${departments?.length ?? 0}, designations ${designations?.length ?? 0}, employees ${employees.length}`);

  if (APPLY) {
    for (const c of companies ?? []) {
      const id = +c.CompID;
      const data = { name: c.CompName, address: c.Address || null, phone: c.Phone || null, email: c.Email || null };
      await prisma.attendanceCompany.upsert({ where: { id }, update: data, create: { id, ...data } });
    }
    for (const d of departments ?? []) {
      await prisma.attendanceDepartment.upsert({ where: { id: +d.DeptID }, update: { name: d.DeptName }, create: { id: +d.DeptID, name: d.DeptName } });
    }
    for (const d of designations ?? []) {
      await prisma.attendanceDesignation.upsert({ where: { id: +d.DesgID }, update: { name: d.DesgName }, create: { id: +d.DesgID, name: d.DesgName } });
    }
  }

  let n = 0;
  for (const e of employees) {
    const empCode = e["Empcode"];
    if (!empCode) continue;
    const data = {
      enrollNo: e["Enroll No"] || null,
      name: e["Name"] || empCode,
      active: !/^de\s*active/i.test(e["ActiveStatus(Active/De Active)"] ?? ""),
      companyId: e["CompID"] ? +e["CompID"] : null,
      departmentId: e["DeptID"] ? +e["DeptID"] : null,
      designationId: e["DesgID"] ? +e["DesgID"] : null,
      category: catName.get(e["CatID"]) ?? null,
      mobile: e["Mobile"] || null,
      email: e["Email"] || null,
      shift: e["Shift"] || e["Auto Shift(A/B/C)"] || null,
      weeklyOff1: e["WO1"] || null,
      weeklyOff2: e["WO2"] || null,
      dateOfJoining: toDate(e["DOJ"]),
      dateOfBirth: toDate(e["DOB"]),
      dateOfRelieving: toDate(e["DOR"]),
      syncedAt: new Date(),
    };
    if (APPLY) await prisma.attendanceEmployee.upsert({ where: { empCode }, update: data, create: { empCode, ...data } });
    n++;
  }
  console.log(`${n} employee(s) ${APPLY ? "written" : "would be written"}`);
  console.log(APPLY ? "\nDone.\n" : "\nDry run complete — re-run with --apply to write.\n");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
