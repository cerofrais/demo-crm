/**
 * Chart colour.
 *
 * Eight categorical slots in a fixed order, checked for colour-blind
 * separation of neighbouring slots on this app's white card (light) and its
 * dark surface. Three of the light steps are below 3:1 against white, which is
 * why every chart also has a legend or labels and a table view. Age and
 * length-of-stay bands are ordered, so they get one blue ramp, light to dark, checked as an ordinal ramp
 * at every length from two to seven. "Other" and the unknowns are greys: they
 * are not categories and must not look like one.
 */
import type { Bucket } from "@/lib/analytics/result";
import { NIGHT_BANDS, type Dimension } from "@/lib/analytics/schema";

export function VizStyles() {
  return (
    <style>{`
      .viz-root {
        --viz-1: #2a78d6; --viz-2: #eb6834; --viz-3: #1baf7a; --viz-4: #eda100;
        --viz-5: #e87ba4; --viz-6: #008300; --viz-7: #6250d6; --viz-8: #e34948;
        --viz-unknown: #bdbbb2; --viz-other: #7f7d76; --viz-surface: hsl(var(--card));
      }
      .dark .viz-root {
        --viz-1: #3987e5; --viz-2: #d95926; --viz-3: #199e70; --viz-4: #c98500;
        --viz-5: #d55181; --viz-6: #0ca30c; --viz-7: #9085e9; --viz-8: #e66767;
        --viz-unknown: #55544f; --viz-other: #8f8d86;
      }
    `}</style>
  );
}

const slot = (n: number) => `var(--viz-${n})`;

const AGE_RAMPS: Record<number, string[]> = {
  1: ["#2771ca"],
  2: ["#86b6ef", "#0d366b"],
  3: ["#86b6ef", "#2771ca", "#0d366b"],
  4: ["#86b6ef", "#3987e5", "#1c5cab", "#0d366b"],
  5: ["#86b6ef", "#4e93e7", "#2771ca", "#19529a", "#0d366b"],
  6: ["#86b6ef", "#599be8", "#307edc", "#2164b7", "#164c91", "#0d366b"],
  7: ["#86b6ef", "#619fe9", "#3987e5", "#2771ca", "#1c5cab", "#14498b", "#0d366b"],
};

/** A source or gender keeps its colour whatever else is on the chart, so a
 *  filter that removes one does not repaint the others. */
const FIXED_SLOTS: Partial<Record<Dimension, Record<string, number>>> = {
  source: {
    website_form: 1,
    whatsapp: 2,
    instagram: 3,
    facebook: 4,
    referral: 5,
    phone: 6,
    walk_in: 7,
    email: 8,
  },
  gender: { female: 1, male: 2, other: 3 },
  payment_type: { paid: 1, complimentary: 2, gift_voucher: 3 },
  occupancy: { single: 1, double: 2, triple: 3, day_tour: 4 },
  visit_kind: { overnight: 1, day: 2 },
  visitor_type: { new: 1, repeat: 2 },
  crm_match: { matched: 1, unmatched: 2 },
};

export function bucketColors(dim: Dimension | null, buckets: readonly Bucket[], bandCount: number): Map<string, string> {
  const out = new Map<string, string>();
  const named = buckets.filter((b) => b.kind === "value");
  for (const b of buckets) {
    if (b.kind === "unknown") out.set(b.key, "var(--viz-unknown)");
    if (b.kind === "other") out.set(b.key, "var(--viz-other)");
  }

  if (dim === "age_group" || dim === "nights") {
    const count = dim === "nights" ? NIGHT_BANDS.length : bandCount;
    const ramp = AGE_RAMPS[Math.min(7, Math.max(1, count))];
    // A band's colour comes from its place in the whole scale, not from how
    // many of the bands happen to be on this chart.
    const place = (key: string) =>
      dim === "nights" ? NIGHT_BANDS.findIndex((n) => n.key === key) : Number(key.slice(3));
    for (const b of named) out.set(b.key, ramp[place(b.key)] ?? ramp[ramp.length - 1]);
    return out;
  }

  const fixed = (dim && FIXED_SLOTS[dim]) || {};
  const taken = new Set(named.map((b) => fixed[b.key]).filter(Boolean));
  const free = [1, 2, 3, 4, 5, 6, 7, 8].filter((n) => !taken.has(n));
  for (const b of named) {
    // Past eight there is no ninth hue to invent: the rest are grey and are
    // told apart by their labels.
    const n = fixed[b.key] ?? free.shift();
    out.set(b.key, n ? slot(n) : "var(--viz-other)");
  }
  return out;
}
