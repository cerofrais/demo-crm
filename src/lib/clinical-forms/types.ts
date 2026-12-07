/** What the clinical-form API sends the screen. No server imports. */
import type { ClinicalAnswers, ClinicalFormType } from "./definitions";

export type ClinicalFormStatusValue = "draft" | "completed";
export type ClinicalFormSourceValue = "software" | "scan";

export interface ClinicalFormSummaryDTO {
  id: string;
  guestId: string;
  formType: ClinicalFormType;
  /** "yyyy-mm-dd" — the date on the form. */
  formDate: string;
  status: ClinicalFormStatusValue;
  source: ClinicalFormSourceValue;
  createdByName: string;
  updatedByName: string;
  completedByName: string | null;
  completedAt: string | null;
  createdAt: string;
  /** Also the version a save must quote back, so two people cannot silently
   *  overwrite each other. */
  updatedAt: string;
  attachmentCount: number;
  /** Completed at some point, even if reopened since — part of the medical
   *  record, so no longer a doctor's to delete. */
  everCompleted: boolean;
}

export interface ClinicalAttachmentDTO {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  inline: boolean;
  createdAt: string;
}

export interface ClinicalFormDetailDTO extends ClinicalFormSummaryDTO {
  schemaVersion: number;
  answers: ClinicalAnswers;
  /** Null when this user may not read medical documents. */
  attachments: ClinicalAttachmentDTO[] | null;
  /** Changes made after completion; the earlier answers are kept. */
  revisions: { id: string; savedByName: string; createdAt: string }[];
}

export interface ClinicalGuestDTO {
  id: string;
  fullName: string;
  uhid: string | null;
  phone: string | null;
  gender: string | null;
  age: number | null;
  preArrivalCount: number;
  complimentaryCount: number;
  /** People named on this card's pre-arrival records who are not the guest. */
  otherPeopleOnCard: string[];
}

export interface ClinicalGuestFormsDTO {
  guest: ClinicalGuestDTO;
  forms: ClinicalFormSummaryDTO[];
}

export interface ClinicalGuestRowDTO {
  id: string;
  fullName: string;
  uhid: string | null;
  phone: string | null;
  formCount: number;
  /** Room code when the guest is checked in now. */
  inRoom: string | null;
}
