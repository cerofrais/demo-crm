/** The "source" of a lead in SQL: the channel, or for a website lead the form
 *  it came from, keyed as lib/lead-source.ts keys it. */
import { Prisma } from "@prisma/client";

export function sourceKeySql(alias: "e"): Prisma.Sql {
  const a = Prisma.raw(alias);
  return Prisma.sql`CASE WHEN ${a}.source = 'website_form' AND ${a}."websiteForm" IS NOT NULL
               THEN 'form:' || ${a}."websiteForm" ELSE ${a}.source::text END`;
}

/** Picking "website_form" takes in every form. */
export function sourceInSql(values: string[]): Prisma.Sql {
  const exact = Prisma.sql`source IN (${Prisma.join(values)})`;
  return values.includes("website_form") ? Prisma.sql`(${exact} OR source LIKE 'form:%')` : exact;
}
