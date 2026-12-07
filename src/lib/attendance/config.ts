import rawConfig from "../../../config/teamoffice.json";

/**
 * The TeamOffice sync's settings — config/teamoffice.json for timing and
 * behaviour, .env for the secrets.
 *
 * The split is deliberate: the JSON is committed and reviewable, and nothing
 * in it is sensitive. Credentials stay in .env, which means a deployment that
 * has not been given API access still builds and runs — the attendance pages
 * serve whatever the last sync stored and say so, rather than the app failing
 * to boot over a missing key.
 */
export interface TeamOfficeConfig {
  baseUrl: string;
  transport: "portal" | "api";
  syncEveryMinutes: number;
  recentDays: number;
  historyDays: number;
  requestTimeoutMs: number;
  retries: number;
  retryBackoffMs: number;
  staleAfterMinutes: number;
}

export const teamOfficeConfig: TeamOfficeConfig = {
  baseUrl: rawConfig.baseUrl,
  // Anything but a literal "api" is the portal: the default has to be the path
  // that works with an ordinary login, and a typo should not switch to the one
  // that needs an account the site may not have.
  transport: rawConfig.transport === "api" ? "api" : "portal",
  syncEveryMinutes: rawConfig.syncEveryMinutes,
  recentDays: rawConfig.recentDays,
  historyDays: rawConfig.historyDays,
  requestTimeoutMs: rawConfig.requestTimeoutMs,
  retries: rawConfig.retries,
  retryBackoffMs: rawConfig.retryBackoffMs,
  staleAfterMinutes: rawConfig.staleAfterMinutes,
};

export interface TeamOfficeCredentials {
  corporateId: string;
  username: string;
  password: string;
}

/**
 * The API credentials, or null when the deployment has not been given any.
 *
 * Null is a normal, supported state, not an error: TeamOffice sells API
 * access separately from the web portal, so a site may legitimately run with
 * the attendance feature on and no credentials — reading from our own mirror
 * and saying so. Only a sync attempt treats null as a failure.
 */
export function teamOfficeCredentials(): TeamOfficeCredentials | null {
  const corporateId = process.env.TEAMOFFICE_CORPORATE_ID?.trim();
  const username = process.env.TEAMOFFICE_API_USERNAME?.trim();
  const password = process.env.TEAMOFFICE_API_PASSWORD?.trim();
  if (!corporateId || !username || !password) return null;
  return { corporateId, username, password };
}

/**
 * The Basic-auth value for api.etimeoffice.com.
 *
 * Their scheme is unusual and worth stating plainly: the three parts are
 * joined by colons into the USERNAME half of HTTP Basic, with an empty
 * password half — "corporate:user:pass" base64'd, not "user:pass". Sending it
 * the ordinary way authenticates as nobody and comes back 404, which reads
 * like a wrong URL rather than a wrong credential.
 */
export function basicAuthHeader(creds: TeamOfficeCredentials): string {
  const joined = `${creds.corporateId}:${creds.username}:${creds.password}`;
  return `Basic ${Buffer.from(joined, "utf8").toString("base64")}`;
}
