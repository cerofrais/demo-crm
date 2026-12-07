/**
 * What the doctor's call on a lead lets it do. A lead marked "Needs phone
 * consult" or "Rejected" cannot be moved into any column that follows Doctor
 * Consultation. Marking the consultation done accepts the lead; a doctor who
 * is rejecting it after the call sends it to Lost/Dead instead. Moving it back
 * (RNR, Pipeline), to Non-Leads or to Lost/Dead stays possible. Client-safe.
 */
import type { EnquiryStage } from "@prisma/client";

export const STAGES_AFTER_CONSULTATION: readonly EnquiryStage[] = ["payment_received", "booking_confirmed", "converted"];

export interface ConsultState {
  doctorDecision: string | null;
  consultationDoneAt: Date | string | null;
}

export type DoctorHold = "awaiting_consult" | "rejected";

export function awaitingPhoneConsult(lead: ConsultState): boolean {
  return lead.doctorDecision === "needs_phone_consult" && !lead.consultationDoneAt;
}

export function doctorHold(lead: ConsultState): DoctorHold | null {
  if (lead.doctorDecision === "rejected") return "rejected";
  return awaitingPhoneConsult(lead) ? "awaiting_consult" : null;
}

/** Why this move is refused, if it is. A lead already past the consultation
 *  (moved there before this rule) carries on as before. */
export function heldMove(lead: ConsultState & { stage: EnquiryStage }, to: EnquiryStage): DoctorHold | null {
  if (!STAGES_AFTER_CONSULTATION.includes(to) || STAGES_AFTER_CONSULTATION.includes(lead.stage)) return null;
  return doctorHold(lead);
}

export const HOLD_MESSAGE: Record<DoctorHold, string> = {
  awaiting_consult: "The doctor asked for a phone consultation. This lead can move on once it is marked done.",
  rejected: "The doctor rejected this lead, so it can't move forward. Request Lost/Dead, or ask the doctor to change the decision.",
};

/** Said beside a stage that can't be picked yet. */
export const HOLD_OPTION_NOTE: Record<DoctorHold, string> = {
  awaiting_consult: "after phone consultation",
  rejected: "rejected by doctor",
};
