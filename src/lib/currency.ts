/**
 * The currency a lead's money is in.
 *
 * Every amount on a lead — the quote, the per-day rate, the total derived
 * from them — is in ONE currency. A quote in dollars beside a nightly rate in
 * rupees is not a case worth supporting; it is a data-entry mistake with a
 * field to store it in.
 *
 * The columns are still named `quotedPriceINR` / `pricePerDayINR`. The suffix
 * is historical: renaming a Postgres column that the Ask-the-Database
 * catalogue, the AI prompts, the deleted-lead archive and every saved query
 * already refer to would be a wide, risky change for a cosmetic gain. The
 * amount is in `Enquiry.currency`, and that is the only thing that says what
 * the number means.
 */

export const CURRENCIES = ["INR", "USD", "EUR", "GBP"] as const;
export type Currency = (typeof CURRENCIES)[number];

/** What every lead written before this existed is in, and the default. */
export const DEFAULT_CURRENCY: Currency = "INR";

const SYMBOL: Record<Currency, string> = {
  INR: "₹",
  USD: "$",
  EUR: "€",
  GBP: "£",
};

const LABEL: Record<Currency, string> = {
  INR: "₹ Rupee",
  USD: "$ US Dollar",
  EUR: "€ Euro",
  GBP: "£ Pound",
};

/**
 * Indian grouping for rupees (1,20,000), Western for the rest (120,000).
 *
 * Not cosmetic: a rupee figure grouped in thousands reads as the wrong number
 * to the people who work with it all day.
 */
const LOCALE: Record<Currency, string> = {
  INR: "en-IN",
  USD: "en-US",
  EUR: "en-IE",
  GBP: "en-GB",
};

/** Anything unrecognised — an older row, a hand-edited value — reads as INR. */
export function toCurrency(value: string | null | undefined): Currency {
  return (CURRENCIES as readonly string[]).includes(value ?? "")
    ? (value as Currency)
    : DEFAULT_CURRENCY;
}

export function currencySymbol(currency: string | null | undefined): string {
  return SYMBOL[toCurrency(currency)];
}

export function currencyLabel(currency: string | null | undefined): string {
  return LABEL[toCurrency(currency)];
}

/**
 * An amount, in its own currency. Null renders as a dash rather than a zero —
 * "not quoted" and "quoted nothing" are different facts.
 *
 * Whole units only, as every amount in this CRM is: nobody quotes a retreat
 * to the cent, and the trailing ".00" only made the figures harder to scan.
 */
export function formatMoney(
  amount: number | null | undefined,
  currency: string | null | undefined = DEFAULT_CURRENCY,
): string {
  if (amount == null) return "—";
  const c = toCurrency(currency);
  return new Intl.NumberFormat(LOCALE[c], {
    style: "currency",
    currency: c,
    maximumFractionDigits: 0,
  }).format(amount);
}
