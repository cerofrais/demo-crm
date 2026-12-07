/**
 * Who may see the leads in each board column.
 *
 * Stage visibility used to be spelled out in code — Sales loses a lead at
 * Booking Confirmed, the Doctor sees only Doctor Consultation, the Staff lane
 * is Admin-only. Those rules were right but fixed: "let the doctors see
 * Non-Leads" meant a deploy. This makes the same decision a setting on the
 * Permissions page, with the code rules as its starting point.
 *
 * Two things it deliberately does NOT do:
 *
 *  • It never hides the COLUMN, only the leads inside it. The pipeline reads
 *    as the same shape for everyone, and a role without access sees the
 *    column with its contents withheld — a board that silently loses a step
 *    makes people think the step does not exist.
 *
 *  • It never grants the right to CHANGE anything. canWorkLeadStage still
 *    decides that, and now also requires sight: taking a column away takes
 *    the ability to work it away with it, while giving a column back grants
 *    only the looking.
 */
import type { EnquiryStage } from "@prisma/client";
import { prisma } from "./prisma";
import { logger } from "./logger";
import { STAGE_IDS } from "./kanban";
import { ALL_ROLES, canViewLeadStage, type AppRole } from "./rbac";

/**
 * Always sees every column, whatever the table says.
 *
 * An admin who unticked their own box would lose the board — including the
 * Permissions page's own context for putting it back. The UI renders this
 * column fixed rather than letting the mistake be made and then explained.
 */
export const ALWAYS_VISIBLE_ROLE: AppRole = "ADMIN";

/** stage -> the roles allowed to see its leads. */
export type StageVisibility = Partial<Record<EnquiryStage, AppRole[]>>;

/**
 * What the code says today, per stage — the seed every column starts from
 * and the fallback for a stage nobody has configured.
 *
 * Derived from canViewLeadStage rather than written out again, so a stage
 * added to the pipeline arrives governed by the rules it was written with
 * instead of visible to everyone or to nobody.
 */
export function defaultViewers(stage: EnquiryStage): AppRole[] {
  return ALL_ROLES.filter((r) => canViewLeadStage([r], stage));
}

/** The whole default matrix, for seeding the settings page. */
export function defaultStageVisibility(): Record<EnquiryStage, AppRole[]> {
  return Object.fromEntries(
    STAGE_IDS.map((s) => [s, defaultViewers(s)]),
  ) as Record<EnquiryStage, AppRole[]>;
}

/** The roles in force for one stage: the stored row, or the code default. */
export function viewersFor(rules: StageVisibility, stage: EnquiryStage): AppRole[] {
  const stored = rules[stage];
  const roles = stored ?? defaultViewers(stage);
  return roles.includes(ALWAYS_VISIBLE_ROLE) ? roles : [...roles, ALWAYS_VISIBLE_ROLE];
}

/** May someone holding `roles` see the leads in this column? */
export function canSeeStage(
  rules: StageVisibility,
  roles: AppRole[],
  stage: EnquiryStage | string,
): boolean {
  if (roles.includes(ALWAYS_VISIBLE_ROLE)) return true;
  if (!STAGE_IDS.includes(stage as EnquiryStage)) return false;
  const allowed = viewersFor(rules, stage as EnquiryStage);
  return roles.some((r) => allowed.includes(r));
}

/** The stages this person can see the contents of, in pipeline order. */
export function visibleStageIds(rules: StageVisibility, roles: AppRole[]): EnquiryStage[] {
  return STAGE_IDS.filter((s) => canSeeStage(rules, roles, s));
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

/**
 * Read once and held briefly.
 *
 * Every lead list, every lead fetch and the board's own render ask this
 * question, so a query per call would put one on the hot path of the busiest
 * screen in the CRM. The table is written by hand, perhaps a few times a
 * year, and a write clears the cache — the TTL only covers the case of
 * another process doing the writing.
 */
const TTL_MS = 30_000;
let cached: { value: StageVisibility; at: number } | null = null;

export async function loadStageVisibility(): Promise<StageVisibility> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  try {
    const rows = await prisma.stageVisibilityRule.findMany();
    const value: StageVisibility = {};
    for (const row of rows) {
      // Anything not a current role is dropped rather than carried: a role
      // removed from the product must not keep a column open through a stale
      // row nobody can see on the page.
      value[row.stage] = row.roles.filter((r): r is AppRole => (ALL_ROLES as string[]).includes(r));
    }
    cached = { value, at: Date.now() };
    return value;
  } catch (err) {
    // The board must render. Falling back to the code defaults is the same
    // behaviour this had before the table existed.
    logger.error({ err }, "stage visibility: falling back to code defaults");
    return cached?.value ?? {};
  }
}

/** Called after a write so the next read sees it. */
export function invalidateStageVisibility(): void {
  cached = null;
}

// ---------------------------------------------------------------------------
// What the rest of the app calls
// ---------------------------------------------------------------------------

/**
 * canViewLeadStage, with the admin's matrix applied.
 *
 * The matrix REPLACES the code rule rather than narrowing it — granting the
 * doctors Non-Leads is the whole point, and that is a column canViewLeadStage
 * refuses. The code rule remains the default for a column nobody has touched.
 */
export async function canViewStageNow(roles: AppRole[], stage: EnquiryStage | string): Promise<boolean> {
  return canSeeStage(await loadStageVisibility(), roles, stage);
}

/**
 * canWorkLeadStage, and sight of the column.
 *
 * Taking a column away has to take editing with it, or a role would keep
 * changing leads through the API that it can no longer see on the board.
 * Giving a column back grants only the looking — canWorkLeadStage still
 * decides the rest.
 */
export async function canWorkStageNow(
  roles: AppRole[],
  stage: EnquiryStage | string,
  codeRule: boolean,
): Promise<boolean> {
  return codeRule && (await canViewStageNow(roles, stage));
}

/** The columns this person may see the contents of, in pipeline order. */
export async function visibleStagesNow(roles: AppRole[]): Promise<EnquiryStage[]> {
  return visibleStageIds(await loadStageVisibility(), roles);
}
