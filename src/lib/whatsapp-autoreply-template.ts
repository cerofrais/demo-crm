/**
 * Filling in a template auto-reply's placeholders.
 *
 * A template auto-reply is configured once and then fires for everyone who
 * says the trigger word, so its placeholder values cannot simply be typed in
 * — the first one is almost always the guest's own name, and a rule that
 * greets every guest as "Seema" is worse than no rule at all.
 *
 * So a stored value may be a TOKEN, substituted per guest when the reply
 * goes out. Tokens are spelled "[name]" rather than "{{1}}" on purpose:
 * {{…}} is Meta's own placeholder syntax and appears in the template body
 * right next to these inputs, and two kinds of braces in one dialog is how an
 * admin ends up storing the literal text "{{1}}" as a value.
 *
 * Pure — no DB, no network — so the substitution is unit-testable without a
 * guest or a WABA.
 */

export interface AutoReplyParamToken {
  token: string;
  /** Shown under the input so an admin knows what they can type. */
  label: string;
}

/**
 * Every token understood in a stored param value.
 *
 * Deliberately short. Each one has to be a fact we are certain of for ANY
 * guest who might trigger the rule, and a token that resolves to nothing
 * leaves a visible hole in a message Meta has already approved — so the stay
 * details, the rep's name and the lead's stage are all absent on purpose.
 */
export const AUTOREPLY_PARAM_TOKENS: AutoReplyParamToken[] = [
  { token: "[name]", label: "the guest's first name" },
  { token: "[full_name]", label: "the guest's full name" },
];

/** The guest's first name — "Seema Rani" -> "Seema". */
function firstName(fullName: string | null | undefined): string {
  return (fullName ?? "").trim().split(/\s+/)[0] ?? "";
}

/**
 * The values to send for one guest: stored params with their tokens filled
 * in.
 *
 * A token that resolves to nothing (a guest stored with no name — WhatsApp
 * gives us a number before it gives us a profile name) falls back to the
 * other wording rather than to an empty string: Meta rejects an empty
 * parameter outright, so an empty one would silently drop the whole reply.
 */
export function fillAutoReplyParams(
  params: string[],
  guest: { fullName?: string | null },
): string[] {
  const full = (guest.fullName ?? "").trim();
  const first = firstName(full);
  return params.map((value) =>
    value
      .split("[full_name]")
      .join(full || first || "there")
      .split("[name]")
      .join(first || full || "there"),
  );
}

/**
 * A first guess for each of a template's placeholders when an admin picks it.
 *
 * Name-ish placeholders become the [name] token — these templates all open
 * "Hi {{1}}" — and everything else is left blank for the admin to fill, since
 * a wrong guess sent to every guest who triggers the rule is worse than an
 * empty box the dialog refuses to save. Mirrors suggestTemplateValues() in
 * whatsapp-template-fill.ts, which does the same job for a one-off send.
 */
export function suggestAutoReplyParams(names: string[]): string[] {
  return names.map((name, i) => {
    const key = name.toLowerCase();
    if (key.includes("name") && !key.includes("company") && !key.includes("business")) return "[name]";
    if (/^\d+$/.test(name) && i === 0) return "[name]";
    return "";
  });
}

/** Is this rule configured to answer with a Meta template? */
export function isTemplateReply(rule: {
  templateName: string | null;
  templateLanguage: string | null;
}): boolean {
  return Boolean(rule.templateName && rule.templateLanguage);
}
