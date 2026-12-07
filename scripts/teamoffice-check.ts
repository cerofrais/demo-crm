/**
 * =============================================================================
 * Check that the TEAMOFFICE_* values in .env can sign in, and what comes back.
 *
 *   npx tsx scripts/teamoffice-check.ts           # web portal (the default transport)
 *   npx tsx scripts/teamoffice-check.ts --api     # api.etimeoffice.com instead
 *
 * Prints PASS/FAIL and COUNTS only — never a name, a code, or any part of a
 * credential — so its output is safe to paste into a chat or a ticket.
 *
 * Read-only: signs in, reads the dashboard lists, signs nothing and writes
 * nothing, to TeamOffice or to our database.
 * =============================================================================
 */
import fs from "node:fs";
import path from "node:path";

/**
 * Load .env LITERALLY. Shell `source` splits an unquoted value at a space, so
 * a username like "First Last" arrives truncated and the login is rejected for
 * a reason that has nothing to do with the credentials. Docker's env_file —
 * which is what the app actually runs with — keeps the space, so this does
 * too.
 */
function loadEnv(): void {
  const file = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line || line.trimStart().startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      // An unquoted value ends at " #", as dotenv and docker compose read it —
      // .env lines like `LOG_LEVEL=info   # trace|debug|…` carry a comment.
      value = value.replace(/\s+#.*$/, "");
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

async function main() {
  loadEnv();
  const useApi = process.argv.includes("--api");

  const present = (k: string) => (process.env[k]?.trim() ? "set" : "MISSING");
  console.log("\nTeamOffice connection check");
  console.log(`  TEAMOFFICE_CORPORATE_ID   ${present("TEAMOFFICE_CORPORATE_ID")}`);
  console.log(`  TEAMOFFICE_API_USERNAME   ${present("TEAMOFFICE_API_USERNAME")}`);
  console.log(`  TEAMOFFICE_API_PASSWORD   ${present("TEAMOFFICE_API_PASSWORD")}`);
  console.log(`  transport                 ${useApi ? "api (api.etimeoffice.com)" : "portal (www.etimeoffice.com)"}\n`);

  if (useApi) {
    const { checkConnection } = await import("../src/lib/attendance/teamoffice-client");
    const r = await checkConnection();
    console.log(r.ok ? `PASS  ${r.detail}` : `FAIL  ${r.detail}`);
    process.exit(r.ok ? 0 : 1);
  }

  const { fetchDashboardSnapshot } = await import("../src/lib/attendance/portal-client");
  const { snapshotToDays, unaccountedFor } = await import("../src/lib/attendance/snapshot");
  try {
    const snap = await fetchDashboardSnapshot();
    const days = snapshotToDays(snap);
    console.log("PASS  signed in and read today's lists\n");
    console.log(`  date (IST)        ${snap.date}`);
    for (const [name, rows] of Object.entries(snap.lists)) {
      const printed = snap.counts[name as keyof typeof snap.counts];
      const flag = printed === rows.length ? "" : `   <-- card says ${printed}`;
      console.log(`  ${name.padEnd(16)}  ${String(rows.length).padStart(4)}${flag}`);
    }
    console.log(`\n  rows to store     ${days.length}`);
    console.log(`  on no list        ${unaccountedFor(snap, days).length}  (active, but told nothing today)`);
    process.exit(0);
  } catch (err) {
    console.log(`FAIL  ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

main();
