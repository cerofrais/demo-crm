/**
 * The queries against a real Postgres. Skipped unless
 * ANALYTICS_DB_TEST_URL names a LOCAL development database:
 *
 *   ANALYTICS_DB_TEST_URL=postgresql://…@localhost:5432/tre_crm \
 *     npx vitest run src/lib/analytics/query.db.test.ts
 *
 * Fixtures are written inside one transaction that is always rolled back, so
 * nothing is left behind. They are dated 2003 so that a custom date range
 * sees only them, whatever else the database holds.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Prisma, PrismaClient } from "@prisma/client";
import { ageBandKey, ageStatus } from "./age-bands";
import { openTestDatabase, rolledBack } from "./db-test-support";
import { normalizeValue } from "./normalize";
import { queryWidget } from "./run";
import {
  CHARTS,
  DIMENSIONS,
  METRICS,
  SPLIT_DIMENSIONS,
  UNKNOWN,
  OTHER,
  widgetSchema,
  type Widget,
} from "./schema";
import { starterWidgets } from "./templates";

const URL_TEXT = process.env.ANALYTICS_DB_TEST_URL;

const NOW = new Date("2026-12-01T06:00:00.000Z");
const run = randomUUID().slice(0, 8);

function base(over: Partial<Widget> = {}): Widget {
  return {
    id: "w",
    title: "t",
    dataset: "leads",
    includeNoShows: false,
    includeUpcoming: false,
    metric: "leads",
    groupBy: "age_group",
    splitBy: null,
    chart: "table",
    size: "medium",
    ageBands: [25, 35, 45],
    limit: 10,
    includeNonLeads: false,
    excludeLost: false,
    filters: { date: { preset: "custom", from: "2003-01-01", to: "2003-12-31" } },
    ...over,
  };
}

const years = (n: number) => new Date(NOW.getTime() - (n + 0.5) * 365.25 * 86_400_000);

const GUESTS = [
  { k: "a", dob: years(30), gender: "female", city: "Hyderabad", tags: ["stay", "wa:911"] },
  { k: "b", dob: years(41), gender: "Male", city: "  hyderabad. ", tags: [] },
  { k: "c", dob: null, gender: null, city: "NA", tags: [] },
  // Dated the day the form was filled in, and a mistyped century.
  { k: "d", dob: new Date("2026-11-01T00:00:00Z"), gender: "F", city: "500081", tags: [] },
  { k: "e", dob: new Date("1875-01-01T00:00:00Z"), gender: "prefer not to say", city: "Pune", tags: [] },
  { k: "f", dob: years(24), gender: "other", city: "Mumbai", tags: [] },
  { k: "gone", dob: years(50), gender: "male", city: "Delhi", tags: [], deleted: true },
] as const;

type LeadFixture = {
  g: (typeof GUESTS)[number]["k"];
  at: string;
  stage: Prisma.EnquiryCreateManyInput["stage"];
  source: Prisma.EnquiryCreateManyInput["source"];
  campaign?: string;
  staff?: [string, string];
  tags?: string[];
  lost?: string;
  deleted?: boolean;
};

const LEADS: LeadFixture[] = [
  // 31 Jan 23:59 IST and 1 Feb 00:00 IST — both 31 Jan in UTC.
  { g: "a", at: "2003-01-31T18:29:59.999Z", stage: "converted", source: "instagram", staff: ["s1", "Asha"], tags: ["high-intent", "age:<25", "source:facebook"] },
  { g: "a", at: "2003-01-31T18:30:00.000Z", stage: "new_lead", source: "whatsapp", campaign: "Detox " },
  { g: "b", at: "2003-03-03T05:00:00.000Z", stage: "booking_confirmed", source: "instagram", campaign: "detox", staff: ["s1", "Asha"], tags: ["high-intent"] },
  { g: "c", at: "2003-03-09T20:00:00.000Z", stage: "lost", source: "phone", lost: "Too expensive" },
  { g: "d", at: "2003-04-10T05:00:00.000Z", stage: "lost", source: "phone", lost: "too  expensive." },
  { g: "e", at: "2003-04-11T05:00:00.000Z", stage: "staff", source: "referral", staff: ["s2", "Ravi"] },
  { g: "f", at: "2003-04-12T05:00:00.000Z", stage: "lost", source: "other" },
  { g: "f", at: "2003-05-12T05:00:00.000Z", stage: "non_leads", source: "email" },
  { g: "b", at: "2003-05-13T05:00:00.000Z", stage: "converted", source: "facebook", deleted: true },
  { g: "gone", at: "2003-05-14T05:00:00.000Z", stage: "converted", source: "facebook" },
  // Outside the year, either side of the IST boundary.
  { g: "a", at: "2002-12-31T18:29:59.000Z", stage: "new_lead", source: "walk_in" },
  { g: "a", at: "2003-12-31T18:30:00.000Z", stage: "new_lead", source: "walk_in" },
];

/** Leads inside 2003 IST, the deleted one included, without the Non-Leads one
 *  or the live one on a deleted guest. */
const COUNTED = 8;

describe.skipIf(!URL_TEXT)("analytics queries on a real database", () => {
  let db: PrismaClient;
  const guestIds = new Map<string, string>();

  beforeAll(() => {
    db = openTestDatabase(URL_TEXT!);
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  async function withFixtures(body: (tx: Prisma.TransactionClient) => Promise<void>, timeZone = "UTC") {
    await rolledBack(db, async (tx) => {
      // Day boundaries must not depend on the session's time zone.
      await tx.$executeRawUnsafe(timeZone === "UTC" ? "SET LOCAL TIME ZONE 'UTC'" : "SET LOCAL TIME ZONE 'America/New_York'");
      for (const g of GUESTS) {
        const created = await tx.guest.create({
          data: {
            fullName: `Analytics fixture ${g.k} ${run}`,
            dateOfBirth: g.dob,
            gender: g.gender,
            city: g.city,
            tags: [...g.tags],
            deletedAt: "deleted" in g ? NOW : null,
          },
          select: { id: true },
        });
        guestIds.set(g.k, created.id);
      }
      await tx.enquiry.createMany({
        data: LEADS.map((l) => ({
          guestId: guestIds.get(l.g)!,
          createdAt: new Date(l.at),
          stage: l.stage,
          source: l.source,
          campaignLabel: l.campaign,
          assignedToSub: l.staff?.[0],
          assignedToName: l.staff?.[1],
          tags: l.tags ?? [],
          lostReason: l.lost,
          deletedAt: l.deleted ? NOW : null,
        })),
      });
      await body(tx);
    });
  }

  const ask = (tx: Prisma.TransactionClient, w: Widget, full = false) =>
    queryWidget(tx, widgetSchema.parse(w), NOW, { full });

  const byKey = (r: Awaited<ReturnType<typeof queryWidget>>) =>
    Object.fromEntries(r.groups.map((g) => [g.key, g.total.value]));

  it("counts the age distribution, with unknown and impossible ages in their own bucket", async () => {
    await withFixtures(async (tx) => {
      const r = await ask(tx, base());
      expect(r.total.records).toBe(COUNTED);

      // The same answer worked out in TypeScript from the fixtures.
      const expected: Record<string, number> = { age0: 0, age1: 0, age2: 0, age3: 0 };
      for (const l of LEADS) {
        const ist = new Date(new Date(l.at).getTime() + 330 * 60_000).getUTCFullYear();
        if (l.g === "gone" || l.stage === "non_leads" || ist !== 2003) continue;
        const g = GUESTS.find((x) => x.k === l.g)!;
        const key = ageBandKey(ageStatus(g.dob, NOW).age, [25, 35, 45]);
        expected[key] = (expected[key] ?? 0) + 1;
      }
      expect(byKey(r)).toEqual(expected);
      expect(r.groups.at(-1)).toMatchObject({ key: UNKNOWN, label: "Age unknown" });
      expect(r.coverage[0].text).toContain("Age known for 5 of 8 leads");
      expect(r.coverage[0].text).toContain("2 with an impossible age on the guest card");
      expect(r.notes.join(" ")).toContain("Not counted: 1 in the Non-Leads column");
    });
  });

  it("uses a form's stated age where the date of birth is missing or impossible", async () => {
    const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
    const cards = [
      { dob: null, formAge: 40, formAgeOn: day("2024-11-01") }, // 42 by now
      { dob: years(30), formAge: 60, formAgeOn: day("2026-11-01") }, // the birth date wins
      { dob: day("2026-11-01"), formAge: 50, formAgeOn: day("2026-11-01") }, // typed today
      { dob: null, formAge: 7, formAgeOn: day("2026-11-01") }, // too young to believe
      { dob: day("2026-11-01"), formAge: 5, formAgeOn: day("2026-11-01") }, // neither
      { dob: null, formAge: 40, formAgeOn: null }, // nothing to count from
      { dob: null, formAge: null, formAgeOn: null },
    ];
    await rolledBack(db, async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'America/New_York'");
      for (const [i, c] of cards.entries()) {
        await tx.guest.create({
          data: {
            fullName: `Analytics stated age ${i} ${run}`,
            dateOfBirth: c.dob,
            formAge: c.formAge,
            formAgeOn: c.formAgeOn,
            enquiries: { create: { createdAt: new Date("2003-06-10T05:00:00.000Z"), source: "pre_arrival" } },
          },
        });
      }
      const r = await ask(tx, base());

      const expected: Record<string, number> = { age0: 0, age1: 0, age2: 0, age3: 0 };
      for (const c of cards) {
        const key = ageBandKey(ageStatus(c.dob, NOW, c).age, [25, 35, 45]);
        expected[key] = (expected[key] ?? 0) + 1;
      }
      expect(expected).toEqual({ age0: 0, age1: 1, age2: 1, age3: 1, [UNKNOWN]: 4 });
      expect(byKey(r)).toEqual(expected);
      expect(r.coverage[0].text).toContain("Age known for 3 of 7 leads");
      expect(r.coverage[0].text).toContain("2 with an impossible age on the guest card");
    });
  });

  it("groups cities regardless of spacing and case, and treats junk as unknown", async () => {
    await withFixtures(async (tx) => {
      const r = await ask(tx, base({ groupBy: "city" }));
      expect(byKey(r)).toEqual({ hyderabad: 4, mumbai: 1, pune: 1, [UNKNOWN]: 2 });
      expect(r.coverage[0].text).toBe("City known for 6 of 8 leads");
      expect(normalizeValue("  hyderabad. ")).toBe("hyderabad");
      const g = await ask(tx, base({ groupBy: "gender" }));
      expect(byKey(g)).toEqual({ female: 3, male: 2, other: 1, [UNKNOWN]: 2 });
    });
  });

  it("cuts months at IST midnight whatever the session time zone", async () => {
    for (const zone of ["UTC", "other"]) {
      await withFixtures(async (tx) => {
        const r = await ask(tx, base({ groupBy: "month", chart: "line" }));
        expect(r.groups).toHaveLength(12);
        expect(r.groups.slice(0, 6).map((g) => g.total.value)).toEqual([1, 1, 2, 3, 1, 0]);
        const jan = await ask(
          tx,
          base({ groupBy: "source", filters: { date: { preset: "custom", from: "2003-02-01", to: "2003-02-01" } } }),
        );
        expect(byKey(jan)).toEqual({ whatsapp: 1 });
        // 10 Mar 01:30 IST is still 9 Mar in UTC, and a Monday only in India.
        const dow = await ask(tx, base({ groupBy: "weekday" }));
        expect(byKey(dow)["1"]).toBe(2);
        const week = await ask(tx, base({ groupBy: "week" }));
        expect(byKey(week)["2003-03-10"]).toBe(1);
      }, zone);
    }
  });

  it("counts distinct guests, won leads and conversion", async () => {
    await withFixtures(async (tx) => {
      const guests = await ask(tx, base({ metric: "guests", groupBy: "source" }));
      expect(guests.total.value).toBe(6);
      expect(guests.groups.reduce((n, g) => n + (g.total.value ?? 0), 0)).toBe(8);
      expect(guests.overlapping).toBe(true);
      expect((await ask(tx, base({ metric: "won", groupBy: null, chart: "number" }))).total.value).toBe(2);
      const rate = await ask(tx, base({ metric: "conversion_rate", groupBy: "source" }));
      expect(rate.total.value).toBe(25);
      expect(byKey(rate).instagram).toBe(100);
      expect(byKey(rate).phone).toBe(0);
    });
  });

  it("treats tags as many-valued, leaving out the tags that only repeat a column", async () => {
    await withFixtures(async (tx) => {
      const r = await ask(tx, base({ groupBy: "tag" }));
      expect(byKey(r)).toEqual({ stay: 2, "wa:911": 2, "high-intent": 2, [UNKNOWN]: 5 });
      expect(r.total.records).toBe(COUNTED);
    });
  });

  it("counts deleted leads as lost, keeps parked ones, drops merged ones, and can leave lost out", async () => {
    await withFixtures(async (tx) => {
      const make = (stage: LeadFixture["stage"]) =>
        tx.enquiry.create({
          data: { guestId: guestIds.get("c")!, createdAt: new Date("2003-06-01T05:00:00Z"), stage, source: "walk_in", deletedAt: NOW },
          select: { id: true },
        });
      const merge = (sourceEnquiryId: string, undoneAt: Date | null) =>
        tx.leadMerge.create({
          data: {
            sourceEnquiryId, undoneAt, targetEnquiryId: randomUUID(),
            sourceGuestId: guestIds.get("c")!, targetGuestId: guestIds.get("a")!, mergedBySub: "test",
          },
        });
      await make("staff");
      await make("non_leads");
      await make("rnr");
      await merge((await make("new_lead")).id, null);
      await merge((await make("contacted")).id, NOW);

      const stages = base({ groupBy: "stage" });
      const all = await ask(tx, stages);
      // Lost: the three live ones, the deleted conversion, the deleted RNR and
      // the one whose merge was undone.
      expect(byKey(all)).toMatchObject({ lost: 6, staff: 2, converted: 1, new_lead: 1, rnr: 0 });
      expect(all.total.records).toBe(COUNTED + 3);
      expect(all.notes.join(" ")).toContain("Not counted: 2 in the Non-Leads column");

      const without = await ask(tx, { ...stages, excludeLost: true });
      expect(without.total.records).toBe(COUNTED + 3 - 6);
      expect(without.groups.map((g) => g.key)).not.toContain("lost");
      expect(without.notes.join(" ")).toContain("Not counted: 6 in Lost / Dead");
      expect(without.filterSummary).toContain("Lost / Dead left out");

      const rate = await ask(tx, base({ metric: "conversion_rate", groupBy: null, chart: "number", excludeLost: true }));
      expect(rate.total.value).toBe(40);
      const reasons = await ask(tx, base({ groupBy: "lost_reason", excludeLost: true }));
      expect(reasons.total.records).toBe(6);
    });
  });

  it("limits lost reasons to lost leads", async () => {
    await withFixtures(async (tx) => {
      const r = await ask(tx, base({ groupBy: "lost_reason" }));
      expect(byKey(r)).toEqual({ "too expensive": 2, [UNKNOWN]: 2 });
      expect(r.coverage[0].text).toBe("Lost reason recorded for 2 of 4 lost leads");
    });
  });

  it("reports what each filter leaves out", async () => {
    await withFixtures(async (tx) => {
      const filters = {
        date: base().filters.date,
        age: { min: 25, max: 45, includeUnknown: false },
        genders: ["female" as const, "male" as const],
      };
      const r = await ask(tx, base({ groupBy: "source", filters }));
      expect(r.total.records).toBe(4);
      const age = r.coverage.find((c) => c.field === "age")!;
      // Female or male, any age: a, a, b, b, d.
      expect(age.text).toContain("Age known for 4 of 5 leads");
      expect(age.text).toContain("leaves out the 1 with no known age");
      const kept = await ask(
        tx,
        base({ groupBy: "source", filters: { ...filters, age: { ...filters.age, includeUnknown: true } } }),
      );
      expect(kept.total.records).toBe(5);
    });
  });

  it("applies every filter, including the unknown choices and hostile text", async () => {
    await withFixtures(async (tx) => {
      const date = base().filters.date;
      const cases: [Widget["filters"], number][] = [
        [{ date, cities: [" Hyderabad"] }, 4],
        [{ date, cities: [UNKNOWN] }, 2],
        [{ date, cities: ["NA"] }, 0],
        [{ date, cities: ["x'; DROP TABLE \"Guest\"; --"] }, 0],
        [{ date, sources: ["instagram", "phone"] }, 4],
        [{ date, stages: ["lost"] }, 4],
        [{ date, stages: ["non_leads"] }, 1],
        [{ date, campaigns: ["DETOX"] }, 2],
        [{ date, campaigns: [UNKNOWN] }, 6],
        [{ date, tags: ["high-intent"] }, 2],
        [{ date, tags: [UNKNOWN, "stay"] }, 7],
        [{ date, tags: ["') OR 1=1 --"] }, 0],
        [{ date, staff: ["s1"] }, 2],
        [{ date, staff: ["s2", UNKNOWN] }, 6],
        [{ date, genders: [UNKNOWN] }, 2],
      ];
      for (const [filters, expected] of cases) {
        const r = await ask(tx, base({ groupBy: "source", filters }));
        expect(r.total.records, JSON.stringify(filters)).toBe(expected);
      }
      expect(await tx.guest.count({ where: { fullName: { contains: run } } })).toBe(GUESTS.length);
    });
  });

  it("folds a long tail into Other without double counting, and not in a download", async () => {
    await withFixtures(async (tx) => {
      const r = await ask(tx, base({ groupBy: "source", limit: 3 }));
      const other = r.groups.find((g) => g.key === OTHER)!;
      expect(r.groups.filter((g) => g.kind === "value")).toHaveLength(3);
      expect(other.label).toMatch(/^Other \(\d+ more\)$/);
      expect(r.groups.reduce((n, g) => n + g.total.records, 0)).toBe(COUNTED);
      const full = await ask(tx, base({ groupBy: "source", limit: 3 }), true);
      expect(full.groups.some((g) => g.key === OTHER)).toBe(false);
    });
  });

  it("runs every metric × group × split the schema allows, and the cells add up", async () => {
    await withFixtures(async (tx) => {
      let ran = 0;
      for (const metric of METRICS) {
        for (const groupBy of [null, ...DIMENSIONS]) {
          for (const splitBy of [null, ...SPLIT_DIMENSIONS]) {
            const chart = groupBy ? "table" : "number";
            const w = base({ metric, groupBy, splitBy, chart });
            if (!widgetSchema.safeParse(w).success) continue;
            const r = await ask(tx, w);
            ran++;
            if (metric === "leads" && !r.overlapping && groupBy) {
              expect(r.groups.reduce((n, g) => n + g.total.records, 0), `${groupBy}/${splitBy}`).toBe(r.total.records);
              if (splitBy) {
                for (const g of r.groups) expect(g.values.reduce((n, c) => n + c.records, 0)).toBe(g.total.records);
              }
            }
          }
        }
      }
      expect(ran).toBeGreaterThan(300);
    });
  }, 120_000);

  it("runs every chart type, with every filter at once, over all time and folded", async () => {
    await withFixtures(async (tx) => {
      const everything: Widget["filters"] = {
        date: { preset: "all" },
        age: { min: 20, max: 60, includeUnknown: true },
        genders: ["female", UNKNOWN],
        cities: ["hyderabad", UNKNOWN],
        sources: ["instagram", "whatsapp", "phone"],
        stages: ["new_lead", "converted", "lost"],
        campaigns: ["detox", UNKNOWN],
        tags: ["stay", UNKNOWN],
        staff: ["s1", UNKNOWN],
      };
      for (const metric of METRICS) {
        for (const chart of CHARTS) {
          for (const groupBy of [null, "month", "city", "tag"] as const) {
            for (const splitBy of [null, "source"] as const) {
              const w = base({ metric, chart, groupBy, splitBy, filters: everything, limit: 3 });
              if (!widgetSchema.safeParse(w).success) continue;
              await ask(tx, w);
              await ask(tx, w, true);
            }
          }
        }
      }
      for (const preset of ["today", "last_7_days", "last_30_days", "last_90_days", "this_month", "last_month", "last_12_months", "this_year", "this_financial_year"] as const) {
        await ask(tx, base({ filters: { date: { preset } } }));
      }
      for (const w of starterWidgets()) await ask(tx, w);
    });
  }, 120_000);

  it("answers over an empty range", async () => {
    await withFixtures(async (tx) => {
      const r = await ask(tx, base({ filters: { date: { preset: "custom", from: "2001-01-01", to: "2001-01-02" } } }));
      expect(r.total.records).toBe(0);
      expect(r.groups).toEqual([]);
      const rate = await ask(tx, base({ metric: "conversion_rate", groupBy: null, chart: "number", filters: { date: { preset: "custom", from: "2001-01-01", to: "2001-01-02" } } }));
      expect(rate.total.value).toBeNull();
    });
  });
});
