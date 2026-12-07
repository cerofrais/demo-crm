import type { ClinicalFormType } from "./definitions";
import { GUEST_ADMISSION_LAYOUT } from "./pdf-layout-admission";
import { DAILY_FOLLOW_UP_LAYOUT, PHYSIO_PROGRESSION_LAYOUT, THERAPY_CHART_LAYOUT } from "./pdf-layout-charts";
import { ACUPUNCTURE_CONSENT_LAYOUT, COLON_HYDROTHERAPY_CONSENT_LAYOUT, THERAPY_CONSENT_LAYOUT } from "./pdf-layout-consents";
import { DISCHARGE_SUMMARY_LAYOUT } from "./pdf-layout-discharge";
import { PHYSIO_ASSESSMENT_LAYOUT } from "./pdf-layout-physio";
import type { FormLayout } from "./pdf-layout-types";

/** One per form; the Record type makes a new form type without a layout a type
 *  error, and pdf.test.ts holds every field to having a place. */
export const FORM_LAYOUTS: Record<ClinicalFormType, FormLayout> = {
  guest_admission: GUEST_ADMISSION_LAYOUT,
  therapy_chart: THERAPY_CHART_LAYOUT,
  daily_follow_up: DAILY_FOLLOW_UP_LAYOUT,
  discharge_summary: DISCHARGE_SUMMARY_LAYOUT,
  acupuncture_consent: ACUPUNCTURE_CONSENT_LAYOUT,
  colon_hydrotherapy_consent: COLON_HYDROTHERAPY_CONSENT_LAYOUT,
  physio_assessment: PHYSIO_ASSESSMENT_LAYOUT,
  physio_progression: PHYSIO_PROGRESSION_LAYOUT,
  therapy_consent: THERAPY_CONSENT_LAYOUT,
};
