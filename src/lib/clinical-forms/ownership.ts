/**
 * What happens to clinical forms when guest cards are deleted, merged or split.
 *
 * A clinical form belongs to the PERSON (the Guest), never to a lead, and so do
 * the files attached to it. So:
 *   - wiping a lead's history (either kind of lead hard delete) keeps both,
 *     exactly as it keeps pre-arrival records: they are the medical record, not
 *     engagement history. Such wipes filter documents with
 *     NOT_A_CLINICAL_ATTACHMENT.
 *   - hard-deleting the guest erases both (the form rows cascade; the files are
 *     removed with the guest's other documents).
 *   - moving a person between cards moves the forms and their files together,
 *     and never gives a file an enquiryId — that would hand it to a lead.
 *
 * Kept free of the app's `@/` imports so the repair scripts can load it.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { decryptJson } from "../crypto";
import { samePerson } from "../shared-contact";

/** Document filter for wiping a lead's history: leaves clinical files alone. */
export const NOT_A_CLINICAL_ATTACHMENT = { clinicalFormId: null } satisfies Prisma.DocumentWhereInput;

type Db = PrismaClient | Prisma.TransactionClient;

/** Re-home forms, and every file attached to them, onto another guest card. */
export async function moveClinicalForms(db: Db, formIds: string[], toGuestId: string): Promise<number> {
  if (!formIds.length) return 0;
  const moved = await db.clinicalForm.updateMany({
    where: { id: { in: formIds } },
    data: { guestId: toGuestId },
  });
  await db.document.updateMany({
    where: { clinicalFormId: { in: formIds } },
    data: { guestId: toGuestId, enquiryId: null },
  });
  return moved.count;
}

/** The person's name as the form itself states it, if it states one. */
export function nameWrittenOnForm(answers: unknown): string | null {
  if (!answers || typeof answers !== "object") return null;
  const { name, guestName } = answers as { name?: unknown; guestName?: unknown };
  const written = typeof name === "string" && name.trim() ? name : guestName;
  return typeof written === "string" && written.trim() ? written.trim() : null;
}

/**
 * Whether a form is clearly the leaving person's: it names them, and does not
 * also read as the person staying. A new form is prefilled with the card's own
 * name, so only a name somebody deliberately wrote can point elsewhere. A scan,
 * or a form with no name, is evidence of nothing.
 */
export function formNamesLeaver(written: string | null, leaving: string, staying: string): boolean {
  if (!written || !/[a-z]/i.test(written)) return false;
  return samePerson(written, leaving) && !samePerson(written, staying);
}

export interface CardForm {
  id: string;
  formType: string;
  formDate: string;
  source: string;
  writtenName: string | null;
}

/**
 * Every clinical form on a card with the name written on it, for the repair
 * scripts that split a shared card. Decrypts only to read that name.
 */
export async function clinicalFormsOnCard(db: Db, guestId: string): Promise<CardForm[]> {
  const forms = await db.clinicalForm.findMany({ where: { guestId }, orderBy: { createdAt: "asc" } });
  return forms.map((f) => {
    let writtenName: string | null = null;
    try {
      writtenName = nameWrittenOnForm(
        decryptJson({
          ciphertext: Buffer.from(f.encryptedData),
          iv: Buffer.from(f.iv),
          authTag: Buffer.from(f.authTag),
        }),
      );
    } catch {
      // Unreadable: stays where it is, listed for a person to look at.
    }
    return {
      id: f.id,
      formType: f.formType,
      formDate: f.formDate.toISOString().slice(0, 10),
      source: f.source,
      writtenName,
    };
  });
}
