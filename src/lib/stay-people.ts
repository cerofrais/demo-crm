/**
 * Small pure rules about the people on a stay, kept apart from the database
 * code so the past-stay importer and the booking form agree with the server.
 */

const E164 = /^\+[1-9]\d{6,14}$/;

/**
 * A phone as the guest directory stores it (+<country><number>), or null when
 * it can't be read as one. A bare 10-digit number is taken as Indian — the
 * front desk's notebooks and spreadsheets write numbers that way.
 */
export function normalizeStayPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  const digits = trimmed.replace(/\D/g, "");
  let candidate: string;
  if (trimmed.startsWith("+")) candidate = `+${digits}`;
  else if (/^0?\d{10}$/.test(digits)) candidate = `+91${digits.slice(-10)}`;
  else if (/^91\d{10}$/.test(digits)) candidate = `+${digits}`;
  else if (trimmed.startsWith("00")) candidate = `+${digits.slice(2)}`;
  else return null;
  return E164.test(candidate) ? candidate : null;
}

/** Names compared the way a person would: case, spacing and titles aside. */
export function nameKey(name: string | null | undefined): string {
  return (name ?? "")
    .toLowerCase()
    .replace(/\b(mr|mrs|ms|miss|dr|smt|shri|sri)\b\.?/g, " ")
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export type CompanionPlan =
  /** Use this existing guest. */
  | { kind: "existing"; guestId: string }
  /** Make a new guest record, with or without a phone. */
  | { kind: "create"; fullName: string; phone: string | null; gender: string | null }
  /** Nothing to link — a single room, or a record with no second guest named. */
  | { kind: "none" };

/**
 * What to do about a stay's second occupant.
 *
 *  - an explicit pick wins;
 *  - otherwise a phone that already belongs to a guest means that guest;
 *  - a phone that is the MAIN guest's own is dropped (a couple often share one
 *    number, and Guest.phone is unique), so the partner gets a record without it;
 *  - otherwise a new guest is made from the name.
 *
 * `phoneOwner` is the guest holding the given phone, if any.
 */
export function planCompanion(input: {
  mainGuestId: string;
  companionGuestId?: string | null;
  companionName?: string | null;
  companionPhone?: string | null;
  companionGender?: string | null;
  phoneOwner?: { id: string; deleted: boolean } | null;
}): CompanionPlan {
  if (input.companionGuestId) return { kind: "existing", guestId: input.companionGuestId };
  const name = input.companionName?.trim();
  if (!name) return { kind: "none" };
  const phone = normalizeStayPhone(input.companionPhone);
  const owner = phone ? input.phoneOwner : null;
  if (owner && !owner.deleted && owner.id !== input.mainGuestId) return { kind: "existing", guestId: owner.id };
  // Held by the main guest or by a deleted record: the phone can't be reused.
  const usable = phone && !owner ? phone : null;
  return { kind: "create", fullName: name, phone: usable, gender: input.companionGender || null };
}
