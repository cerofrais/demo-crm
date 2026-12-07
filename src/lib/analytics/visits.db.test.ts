/**
 * The visit queries against a real Postgres. Skipped unless
 * ANALYTICS_DB_TEST_URL names a LOCAL development database (see
 * query.db.test.ts). Every row here is invented, written inside a transaction
 * that is always rolled back.
 *
 * The clock is set to 15 June 2003 so the date presets see only these rows
 * (plus, with upcoming arrivals switched on, nothing later than the custom
 * ranges used for exact counts).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Prisma, PrismaClient } from "@prisma/client";
import { openTestDatabase, rolledBack } from "./db-test-support";
import { queryWidget } from "./run";
import {
  CHARTS,
  DATE_PRESETS,
  METRICS,
  DIMENSIONS,
  SPLIT_DIMENSIONS,
  UNKNOWN,
  widgetSchema,
  type Widget,
} from "./schema";
import { blankWidget } from "./templates";

const URL_TEXT = process.env.ANALYTICS_DB_TEST_URL;
const NOW = new Date("2003-06-15T06:00:00.000Z");
const run = randomUUID().slice(0, 8);
const YEAR = { preset: "custom" as const, from: "2003-01-01", to: "2003-12-31" };

function visits(over: Partial<Widget> = {}): Widget {
  return {
    ...blankWidget("v", "visits"),
    title: "t",
    chart: "table",
    ageBands: [25, 35, 45],
    filters: { date: YEAR },
    ...over,
  };
}

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const SECRET = `SECRET-REMARK-${run}`;
const PHONES = [`+9190000${run}1`, `+9190000${run}2`, `+9190000${run}3`, `+9190000${run}4`];

async function seed(tx: Prisma.TransactionClient) {
  const guest = async (name: string, deleted: boolean) =>
    (
      await tx.guest.create({
        data: { fullName: name, gender: "female", city: "Hyderabad", deletedAt: deleted ? NOW : null },
        select: { id: true },
      })
    ).id;
  const a = await guest(`Visit fixture A ${run}`, false);
  const gone = await guest(`Visit fixture gone ${run}`, true);

  // A's earliest lead that was really a lead came from Instagram.
  await tx.enquiry.createMany({
    data: [
      { guestId: a, source: "email", stage: "non_leads", createdAt: day("2002-01-01") },
      { guestId: a, source: "instagram", stage: "converted", createdAt: day("2002-06-01") },
      { guestId: a, source: "whatsapp", stage: "new_lead", createdAt: day("2003-02-01") },
      { guestId: a, source: "phone", stage: "new_lead", createdAt: day("2001-01-01"), deletedAt: NOW },
    ],
  });

  type Row = Partial<Prisma.VisitRecordCreateManyInput> & { at: string | null };
  const rows: Row[] = [
    // 1–3: guest A with a companion under the same number, then A again.
    { at: "2003-01-31", guestId: a, nights: 3, paymentType: "paid", occupancy: "double", nationality: "Indian", age: 34 },
    { at: "2003-01-31", guestId: a, nights: 3, paymentType: "paid", occupancy: "double", nationality: "india", age: 36 },
    { at: "2003-03-10", guestId: a, nights: 2, paymentType: "complimentary", occupancy: "single", nationality: "INDIA.", age: 34 },
    // 4: a child on a day tour.
    { at: "2003-02-01", phone: PHONES[0], dayVisit: true, paymentType: "gift_voucher", occupancy: "day_tour", nationality: "USA", age: 7 },
    // 5–6: one person, known only by name.
    { at: "2003-04-05", guestName: `John  Smith ${run}`, nights: 5, nationality: "U.S.A." },
    { at: "2003-05-05", guestName: `john smith ${run}`, nationality: "American", age: 130 },
    // 7–8: one past visit and one still to come.
    { at: "2003-05-20", phone: PHONES[1], nights: 7, paymentType: "paid", nationality: "NRI", age: 55 },
    { at: "2003-07-01", phone: PHONES[1], nights: 4, paymentType: "paid", nationality: "NRI", age: 55 },
    // 9: never came. 10: no arrival date.
    { at: "2003-03-15", phone: PHONES[2], nights: 2, paymentType: "paid", didNotArrive: true },
    { at: null, phone: PHONES[3], nights: 1 },
    // 11: matched to a guest since deleted.
    { at: "2003-04-10", guestId: gone, nights: 1, paymentType: "paid", age: 45 },
  ];
  await tx.visitRecord.createMany({
    data: rows.map(({ at, ...r }, i) => ({
      guestName: `Visitor ${i} ${run}`,
      ...r,
      sourceKey: `analytics-test-${run}-${i}`,
      arrivalDate: at ? day(at) : null,
      details: { comments: SECRET },
    })),
  });
}

describe.skipIf(!URL_TEXT)("visit queries on a real database", () => {
  let db: PrismaClient;
  beforeAll(() => {
    db = openTestDatabase(URL_TEXT!);
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  const withFixtures = (body: (tx: Prisma.TransactionClient) => Promise<void>, zone = "UTC") =>
    rolledBack(db, async (tx) => {
      await tx.$executeRawUnsafe(zone === "UTC" ? "SET LOCAL TIME ZONE 'UTC'" : "SET LOCAL TIME ZONE 'America/New_York'");
      await seed(tx);
      await body(tx);
    });

  const ask = (tx: Prisma.TransactionClient, w: Widget, full = false) =>
    queryWidget(tx, widgetSchema.parse(w), NOW, { full });
  const byKey = (r: Awaited<ReturnType<typeof queryWidget>>) =>
    Object.fromEntries(r.groups.map((g) => [g.key, g.total.value]));
  const number = async (tx: Prisma.TransactionClient, over: Partial<Widget>) =>
    (await ask(tx, visits({ groupBy: null, chart: "number", ...over }))).total.value;

  it("leaves out no-shows, upcoming and undated rows, and says how many", async () => {
    await withFixtures(async (tx) => {
      const r = await ask(tx, visits({ groupBy: "payment_type" }));
      expect(r.total.value).toBe(8);
      expect(byKey(r)).toEqual({ paid: 4, complimentary: 1, gift_voucher: 1, [UNKNOWN]: 2 });
      expect(r.excluded).toEqual([
        "1 who didn't arrive",
        "1 upcoming arrival (after today)",
        "1 visit with no arrival date, which the date range can't place",
      ]);
      expect(r.coverage[0].text).toBe("Payment type known for 6 of 8 visits");
      expect(await number(tx, { includeNoShows: true })).toBe(9);
      expect(await number(tx, { includeUpcoming: true })).toBe(9);
      // All time keeps the undated row: nothing says it is in the future.
      const all = await ask(tx, visits({ groupBy: "month", filters: { date: { preset: "all" } } }));
      expect(byKey(all)[UNKNOWN]).toBe(1);
      expect(all.coverage[0].text).toBe("Arrival date known for 8 of 9 visits");
    });
  });

  it("holds upcoming bookings back from a preset that ends today, and counts them", async () => {
    await withFixtures(async (tx) => {
      // Rows already in a development database are later than the test clock,
      // so they look upcoming too. Count them rather than assume there are none.
      const others = await tx.visitRecord.count({
        where: {
          arrivalDate: { gt: day("2003-06-15") },
          didNotArrive: false,
          NOT: { sourceKey: { startsWith: `analytics-test-${run}` } },
        },
      });
      const recent = { filters: { date: { preset: "last_30_days" as const } } };
      const r = await ask(tx, visits({ groupBy: null, chart: "number", ...recent }));
      expect(r.total.value).toBe(1);
      expect(r.excluded).toContain(`${others + 1} upcoming arrival${others ? "s" : ""} (after today)`);
      expect(await number(tx, { ...recent, includeUpcoming: true })).toBe(others + 2);
    });
  });

  it("treats arrival dates as calendar dates in any session time zone", async () => {
    for (const zone of ["UTC", "other"]) {
      await withFixtures(async (tx) => {
        const month = await ask(tx, visits({ groupBy: "month", chart: "line" }));
        expect(month.groups.slice(0, 6).map((g) => g.total.value)).toEqual([2, 1, 1, 2, 2, 0]);
        expect(await number(tx, { filters: { date: { preset: "custom", from: "2003-01-31", to: "2003-01-31" } } })).toBe(2);
        expect(await number(tx, { filters: { date: { preset: "custom", from: "2003-02-01", to: "2003-02-01" } } })).toBe(1);
        // 10 March 2003 was a Monday.
        const week = await ask(tx, visits({ groupBy: "week" }));
        expect(byKey(week)["2003-03-10"]).toBe(1);
        const dow = await ask(tx, visits({ groupBy: "weekday", filters: { date: { preset: "custom", from: "2003-03-10", to: "2003-03-10" } } }));
        expect(byKey(dow)["1"]).toBe(1);
      }, zone);
    }
  });

  it("tells visitors apart by guest, then phone, then name", async () => {
    await withFixtures(async (tx) => {
      expect(await number(tx, { metric: "visitors" })).toBe(5);
      // A (two dates) and John Smith. A's companion alone would not make A a repeat.
      expect(await number(tx, { metric: "repeat_visitors" })).toBe(2);
      // With the booking still to come, the second phone number has two dates too.
      expect(await number(tx, { metric: "repeat_visitors", includeUpcoming: true })).toBe(3);
      const january = { filters: { date: { preset: "custom" as const, from: "2003-01-31", to: "2003-01-31" } } };
      // Judged over the whole history, not just the day asked about.
      expect(await number(tx, { metric: "repeat_visitors", ...january })).toBe(1);
      const r = await ask(tx, visits({ metric: "visitors", groupBy: "payment_type" }));
      expect(r.overlapping).toBe(true);
      expect(r.total.value).toBe(5);
      expect(r.notes.join(" ")).toContain("1 visit shares a guest record, phone or name");
    });
  });

  it("calls a visit a repeat only when the visitor had been on an earlier date", async () => {
    await withFixtures(async (tx) => {
      const r = await ask(tx, visits({ groupBy: "visitor_type" }));
      expect(byKey(r)).toEqual({ new: 6, repeat: 2 });
      const next = await ask(tx, visits({ groupBy: "visitor_type", includeUpcoming: true }));
      expect(byKey(next)).toEqual({ new: 6, repeat: 3 });
    });
  });

  it("adds up guest-nights and averages overnight stays", async () => {
    await withFixtures(async (tx) => {
      const nights = await ask(tx, visits({ metric: "guest_nights", groupBy: "payment_type" }));
      expect(nights.total.value).toBe(21);
      expect(nights.coverage.find((c) => c.field === "nights")!.text).toBe("Number of nights known for 7 of 8 visits");
      const stay = await ask(tx, visits({ metric: "avg_stay", groupBy: null, chart: "number" }));
      expect(stay.total).toMatchObject({ value: 3.5, stays: 6 });
      expect(stay.coverage[0].text).toBe("Number of nights known for 6 of 7 overnight visits");
      const bands = await ask(tx, visits({ groupBy: "nights" }));
      expect(byKey(bands)).toEqual({ n0: 1, n1: 1, n2: 1, n3: 2, n4: 1, n7: 1, [UNKNOWN]: 1 });
      expect(byKey(await ask(tx, visits({ groupBy: "visit_kind" })))).toEqual({ overnight: 7, day: 1 });
    });
  });

  it("uses the age on the list, and what the matched guest says", async () => {
    await withFixtures(async (tx) => {
      const age = await ask(tx, visits({ groupBy: "age_group" }));
      expect(byKey(age)).toEqual({ age0: 1, age1: 2, age2: 1, age3: 2, [UNKNOWN]: 2 });
      expect(age.coverage[0].text).toContain("Age known for 6 of 8 visits · 1 with an impossible age");
      const nationality = await ask(tx, visits({ groupBy: "nationality" }));
      expect(byKey(nationality)).toEqual({ india: 3, "united states": 3, nri: 1, [UNKNOWN]: 1 });
      expect(nationality.groups.map((g) => g.label)).toContain("NRI");
      expect(byKey(await ask(tx, visits({ groupBy: "crm_match" })))).toEqual({ matched: 3, unmatched: 5 });
      // The deleted guest's gender and city are not read.
      expect(byKey(await ask(tx, visits({ groupBy: "gender" })))).toMatchObject({ female: 3, [UNKNOWN]: 5 });
      expect(byKey(await ask(tx, visits({ groupBy: "city" })))).toEqual({ hyderabad: 3, [UNKNOWN]: 5 });
      expect(byKey(await ask(tx, visits({ groupBy: "source" })))).toEqual({ instagram: 3, [UNKNOWN]: 5 });
    });
  });

  it("applies every filter, including the unknown choices and hostile text", async () => {
    await withFixtures(async (tx) => {
      const cases: [Partial<Widget["filters"]>, number][] = [
        [{ paymentTypes: ["paid"] }, 4],
        [{ paymentTypes: [UNKNOWN, "gift_voucher"] }, 3],
        [{ occupancies: ["Double"] }, 2],
        [{ occupancies: [UNKNOWN] }, 4],
        [{ nationalities: ["US"] }, 3],
        [{ nationalities: ["Indian", UNKNOWN] }, 4],
        [{ visitKinds: ["day"] }, 1],
        [{ visitorTypes: ["repeat"] }, 2],
        [{ crmMatch: ["matched"] }, 3],
        [{ genders: ["female"] }, 3],
        [{ cities: ["hyderabad"] }, 3],
        [{ sources: ["instagram"] }, 3],
        [{ sources: ["email"] }, 0],
        [{ age: { min: 1, max: 12, includeUnknown: false } }, 1],
        [{ age: { min: 30, max: 40, includeUnknown: true } }, 5],
        [{ nationalities: [`x'; DROP TABLE "VisitRecord"; --`] }, 0],
        [{ occupancies: ["') OR 1=1 --"] }, 0],
      ];
      for (const [extra, expected] of cases) {
        expect(await number(tx, { filters: { date: YEAR, ...extra } }), JSON.stringify(extra)).toBe(expected);
      }
      expect(await tx.visitRecord.count({ where: { sourceKey: { startsWith: `analytics-test-${run}` } } })).toBe(11);
    });
  });

  it("runs every metric × group × split, adds up, and never lets a name or remark out", async () => {
    await withFixtures(async (tx) => {
      let ran = 0;
      let everything = "";
      for (const metric of METRICS) {
        for (const groupBy of [null, ...DIMENSIONS]) {
          for (const splitBy of [null, ...SPLIT_DIMENSIONS]) {
            const w = visits({ metric, groupBy, splitBy, chart: groupBy ? "table" : "number" });
            if (!widgetSchema.safeParse(w).success) continue;
            const r = await ask(tx, w);
            ran++;
            everything += JSON.stringify(r);
            if ((metric === "visits" || metric === "guest_nights") && groupBy) {
              expect(r.groups.reduce((n, g) => n + g.total.value!, 0), `${groupBy}/${splitBy}`).toBe(r.total.value);
              if (splitBy) {
                for (const g of r.groups) expect(g.values.reduce((n, c) => n + c.value!, 0)).toBe(g.total.value);
              }
            }
          }
        }
      }
      expect(ran).toBeGreaterThan(500);
      expect(everything).not.toContain(SECRET);
      expect(everything.toLowerCase()).not.toContain("smith");
      expect(everything).not.toContain("Visitor ");
      for (const phone of PHONES) expect(everything).not.toContain(phone);
    });
  }, 120_000);

  it("runs every chart and date preset, with every filter at once, folded and in full", async () => {
    await withFixtures(async (tx) => {
      const filters: Widget["filters"] = {
        date: { preset: "all" },
        age: { min: 1, max: 90, includeUnknown: true },
        genders: ["female", UNKNOWN],
        cities: ["hyderabad", UNKNOWN],
        sources: ["instagram"],
        paymentTypes: ["paid", UNKNOWN],
        occupancies: ["double", UNKNOWN],
        nationalities: ["india", UNKNOWN],
        visitKinds: ["overnight", "day"],
        visitorTypes: ["new", "repeat", UNKNOWN],
        crmMatch: ["matched", "unmatched"],
      };
      for (const metric of METRICS) {
        for (const chart of CHARTS) {
          for (const groupBy of [null, "month", "nationality", "gender"] as const) {
            for (const splitBy of [null, "occupancy"] as const) {
              const w = visits({ metric, chart, groupBy, splitBy, filters, limit: 3, includeNoShows: true, includeUpcoming: true });
              if (!widgetSchema.safeParse(w).success) continue;
              await ask(tx, w);
              await ask(tx, w, true);
            }
          }
        }
      }
      for (const preset of DATE_PRESETS.filter((p) => p !== "custom")) {
        for (const includeUpcoming of [false, true]) {
          await ask(tx, visits({ groupBy: "month", includeUpcoming, filters: { date: { preset } } }));
        }
      }
    });
  }, 120_000);
});
