/**
 * Saying what a failed WhatsApp send actually means.
 *
 * Message.errorDetail holds what the provider said — "131026: Message
 * Undeliverable." from Meta, or a bare sentence from Evolution. A rep reading
 * the thread saw only a red "Failed" badge, so every failure looked the same:
 * a number with no WhatsApp account, a marketing cap, a closed 24-hour window
 * and a genuine outage were indistinguishable, and the only ones that are
 * worth acting on are the first and the last.
 *
 * Meta's codes are documented at developers.facebook.com/docs/whatsapp/
 * cloud-api/support/error-codes. The wording here is deliberately plain and
 * says what to DO where there is something to do — "retry" is useless advice
 * for a number that will never have WhatsApp.
 *
 * Pure: no DB, no network, shared by the thread, the broadcast report and
 * anything else that renders a failure.
 */

export interface WhatsAppFailure {
  /** Meta's numeric code, when the provider gave one. */
  code: string | null;
  /** One line a rep can act on. Never empty. */
  summary: string;
  /** The provider's own words, for the tooltip and the CSV. */
  raw: string;
  /**
   * This number has no WhatsApp account — the one failure that is about the
   * RECIPIENT rather than the message, and the only one no retry, template or
   * waiting period will ever fix.
   */
  notOnWhatsApp: boolean;
}

interface Known {
  summary: string;
  notOnWhatsApp?: boolean;
}

const BY_CODE: Record<string, Known> = {
  // The big ones, in order of how often they occur on this deployment.
  "131049": {
    summary: "Meta's marketing limit — this person has had too many promotional messages recently.",
  },
  "131026": {
    // Meta's own text is "Message Undeliverable", which says nothing. In
    // practice on this deployment it is overwhelmingly a number with no
    // WhatsApp account — a lead who typed a landline, or a foreign number
    // that never signed up.
    summary: "No WhatsApp on this number — or it can't receive messages at all.",
    notOnWhatsApp: true,
  },
  "131047": {
    summary: "Their 24-hour reply window has closed — only an approved template can reach them now.",
  },
  "130472": {
    summary: "Meta held this one back as part of a delivery experiment. Not something we control.",
  },
  "131050": {
    summary: "They have opted out of marketing messages from this number.",
  },
  "131051": { summary: "Meta does not support this kind of message." },
  "131052": { summary: "Meta could not download the media that was attached." },
  "131053": { summary: "Meta rejected the attached file — wrong format or too large." },
  "131031": { summary: "Our WhatsApp account is restricted or locked. Check the WABA in Meta Business." },
  "131042": { summary: "Billing problem on the Meta account — no payment method, or it was declined." },
  "133010": { summary: "The sending number is not registered with Meta." },
  "133015": { summary: "The sending number is being re-registered — try again shortly." },
  "132000": { summary: "The template was sent with the wrong number of values." },
  "132001": { summary: "That template does not exist on this number, or the language is wrong." },
  "132005": { summary: "The filled-in template was longer than Meta allows." },
  "132007": { summary: "The template's content broke Meta's formatting rules." },
  "132012": { summary: "A value passed to the template was not in a format Meta accepts." },
  "132015": { summary: "That template is paused by Meta for poor quality." },
  "132016": { summary: "That template was disabled by Meta for poor quality." },
  "131008": { summary: "A required field was missing from the send." },
  "131009": { summary: "Meta rejected one of the values in the send." },
  "131000": { summary: "Something went wrong on Meta's side." },
  "130429": { summary: "We are sending faster than Meta allows — it was rate-limited." },
  "131045": { summary: "The sending number's certificate is not registered with Meta." },
  "368": { summary: "Our WhatsApp account is temporarily blocked for policy violations." },
  "100": { summary: "Meta rejected the request as malformed." },
  "0": { summary: "Meta could not authenticate the request — the access token may have expired." },
};

/**
 * Failures that arrive as a sentence rather than a code — Evolution's errors,
 * and our own. Matched case-insensitively on a distinctive fragment.
 */
const BY_TEXT: Array<{ match: RegExp; value: Known }> = [
  {
    match: /not\s*(on|a)\s*whatsapp|exists["\s:]*false|number\s*does\s*not\s*exist/i,
    value: { summary: "No WhatsApp on this number.", notOnWhatsApp: true },
  },
  {
    match: /fetch failed|ECONNREFUSED|ETIMEDOUT|unreachable|socket hang up/i,
    value: { summary: "We could not reach WhatsApp at all — the message was never sent." },
  },
  { match: /not reachable|Evolution API/i, value: { summary: "The WhatsApp gateway was down when this was sent." } },
  { match: /disconnected|not connected|close/i, value: { summary: "The sending number was disconnected at the time." } },
  { match: /timeout|timed out/i, value: { summary: "WhatsApp did not answer in time — delivery is unknown." } },
];

/**
 * The leading code, in the shapes providers actually use: "131026: …",
 * "131026 - …", "#131026 …", "(#131026) …".
 *
 * A BARE number must be followed by a separator. Without that rule a message
 * opening with a figure — "24 hours have passed…" — would have its first word
 * read as an error code.
 */
const CODE_RE = /^\s*(?:\(#?(\d{2,6})\)|#(\d{2,6})|(\d{2,6})\s*[:\-–])\s*[:\-–]?\s*/;

/**
 * What went wrong, in one line.
 *
 * An unknown code keeps the provider's own words rather than being flattened
 * into "Delivery failed" — a code we have not seen before is exactly the one
 * worth reading verbatim.
 */
export function explainWhatsAppFailure(errorDetail: string | null | undefined): WhatsAppFailure | null {
  const raw = (errorDetail ?? "").trim();
  if (!raw) return null;

  const m = CODE_RE.exec(raw);
  const code = m ? m[1] ?? m[2] ?? m[3] ?? null : null;
  const rest = m ? raw.slice(m[0].length).trim() : raw;

  const known = (code && BY_CODE[code]) || BY_TEXT.find((e) => e.match.test(raw))?.value;
  return {
    code,
    // An unknown code with nothing after it ("139999:") still has to say
    // something — falling through to the raw string keeps the code visible
    // rather than rendering an empty line beside the badge.
    summary: known?.summary || rest || raw,
    raw,
    notOnWhatsApp: known?.notOnWhatsApp ?? false,
  };
}

/** Did this message fail because the number has no WhatsApp account? */
export function failedBecauseNotOnWhatsApp(errorDetail: string | null | undefined): boolean {
  return explainWhatsAppFailure(errorDetail)?.notOnWhatsApp ?? false;
}
