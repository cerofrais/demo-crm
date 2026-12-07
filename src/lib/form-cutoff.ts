/**
 * Which screening forms become LEADS, and which are kept as health records only.
 *
 * The front office works from 1 August 2026: every pre-booking form from then
 * on is a guest who may arrive, so it gets a card. Forms older than that are
 * history — they belong in the guest's health record (so the doctor can see
 * them) but must not flood the board with leads for people who stayed months
 * ago. Where a guest from before the cutoff DOES need a lead, the owner lists
 * them by hand and they are opened individually.
 *
 * "Older" is judged on whichever of the form's own date and the day the email
 * reached us is EARLIER. An email delayed by a mail outage, or one a guest
 * submitted in July and we only synced in August, is still a July form.
 */

/** 00:00 IST on 1 August 2026, as an instant. */
export const FORM_LEAD_CUTOFF = new Date("2026-07-31T18:30:00.000Z");

/** The earlier of the dates we have for a form; either may be missing or invalid. */
export function effectiveFormDate(
  headerDate: Date | null | undefined,
  arrivedAt: Date | null | undefined,
): Date | null {
  const valid = [headerDate, arrivedAt].filter((d): d is Date => d instanceof Date && !Number.isNaN(d.getTime()));
  if (!valid.length) return null;
  return new Date(Math.min(...valid.map((d) => d.getTime())));
}

/**
 * Whether a form with these dates should open a lead. A form with no usable
 * date at all is treated as recent: wrongly opening a card is visible and
 * fixable, wrongly dropping a guest is how people were missed in the first place.
 */
export function formBecomesLead(
  headerDate: Date | null | undefined,
  arrivedAt: Date | null | undefined,
  cutoff: Date = FORM_LEAD_CUTOFF,
): boolean {
  const effective = effectiveFormDate(headerDate, arrivedAt);
  return effective == null || effective.getTime() >= cutoff.getTime();
}
