/**
 * In-stay clinical forms: the rules every route goes through.
 *
 *   - Answers are encrypted at rest exactly as pre-arrival records are
 *     (lib/crypto.ts) and never logged. The Activity log records that
 *     something happened to a form, with its id and type only.
 *   - A blob that cannot be decrypted is an error, never an empty form: an
 *     empty form is one somebody would save over the record.
 *   - Every write quotes the version it was made from, so two people editing
 *     one form cannot silently overwrite each other.
 *   - A completed form is part of the medical record. Changing it (or
 *     reopening it) keeps the earlier answers as a revision, and only an
 *     Administrator can delete it.
 */
import type { ClinicalForm, Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { ApiError, type AuthContext } from "../api";
import { can, canReadDocCategory, isAdmin, type AppRole, type DocCategory } from "../rbac";
import { decryptJson, encryptJson } from "../crypto";
import { logger } from "../logger";
import { healthRecordSchema, type HealthRecord } from "../health";
import { ageFromDob } from "../age";
import { isInlineType } from "../storage";
import { parseFormEmail } from "../medical-form-parser";
import { istDate } from "../stay-billing";
import { clinicalFormDefinition, type ClinicalAnswers, type ClinicalFormDefinition } from "./definitions";
import { formDateFromAnswers, isDateString, parseAnswers, stableStringify } from "./answers";
import { isFutureArrival, issueUhidsOnArrival } from "../uhid";
import {
  otherPeopleOnCard,
  pickOwnRecord,
  pickStay,
  prefillValues,
  prefilledAnswers,
  stayForDate,
  type PrefillStay,
} from "./prefill";
import type {
  ClinicalFormDetailDTO,
  ClinicalFormSourceValue,
  ClinicalFormSummaryDTO,
  ClinicalGuestFormsDTO,
} from "./types";

export type ClinicalActivity =
  | "clinical_form_created"
  | "clinical_form_updated"
  | "clinical_form_completed"
  | "clinical_form_reopened"
  | "clinical_form_deleted";

const STALE_MESSAGE =
  "Someone else changed this form after you opened it. Nothing was saved — reload it to see their version.";

const stale = () => new ApiError("STALE", STALE_MESSAGE, 409);

const countsInclude = { _count: { select: { attachments: true, revisions: true } } } as const;
type FormWithCounts = ClinicalForm & { _count: { attachments: number; revisions: number } };

/** @db.Date columns come back as midnight UTC. */
const dateOnly = (d: Date) => d.toISOString().slice(0, 10);
const toDbDate = (value: string) => new Date(`${value}T00:00:00.000Z`);

function definitionFor(formType: string): ClinicalFormDefinition {
  const def = clinicalFormDefinition(formType);
  if (!def) throw new ApiError("VALIDATION_ERROR", "Unknown form type", 400);
  return def;
}

function toSummary(form: FormWithCounts): ClinicalFormSummaryDTO {
  return {
    id: form.id,
    guestId: form.guestId,
    formType: form.formType as ClinicalFormSummaryDTO["formType"],
    formDate: dateOnly(form.formDate),
    status: form.status,
    source: form.source,
    createdByName: form.createdByName,
    updatedByName: form.updatedByName,
    completedByName: form.completedByName,
    completedAt: form.completedAt?.toISOString() ?? null,
    createdAt: form.createdAt.toISOString(),
    updatedAt: form.updatedAt.toISOString(),
    attachmentCount: form._count.attachments,
    // A completed form can only change by leaving a revision behind, and so can
    // reopening it, so a revision is the lasting mark of "was completed".
    everCompleted: form.status === "completed" || form._count.revisions > 0,
  };
}

export function decryptAnswers(form: {
  id: string;
  encryptedData: Uint8Array;
  iv: Uint8Array;
  authTag: Uint8Array;
}): ClinicalAnswers {
  try {
    const answers = decryptJson<unknown>({
      ciphertext: Buffer.from(form.encryptedData),
      iv: Buffer.from(form.iv),
      authTag: Buffer.from(form.authTag),
    });
    if (!answers || typeof answers !== "object" || Array.isArray(answers)) {
      throw new TypeError("not an answers object");
    }
    return answers as ClinicalAnswers;
  } catch (err) {
    // The error's name only: a JSON parse message can quote the plaintext.
    logger.error(
      { clinicalFormId: form.id, reason: err instanceof Error ? err.name : "unknown" },
      "clinical form decrypt failed",
    );
    throw new ApiError(
      "DECRYPT_FAILED",
      "Could not decrypt this form (check HEALTH_ENCRYPTION_KEY). It has not been changed.",
      500,
    );
  }
}

const encryptedColumns = (answers: ClinicalAnswers) => {
  const blob = encryptJson(answers);
  return { encryptedData: blob.ciphertext, iv: blob.iv, authTag: blob.authTag };
};

async function logActivity(
  db: Prisma.TransactionClient,
  actor: AuthContext,
  action: ClinicalActivity,
  form: { id: string; guestId: string; formType: string },
): Promise<void> {
  await db.activity.create({
    data: {
      guestId: form.guestId,
      actorSub: actor.sub,
      actorRole: actor.roles[0] ?? "DOCTOR",
      actorName: actor.name,
      actionType: action,
      metadata: { clinicalFormId: form.id, formType: form.formType }, // never log form contents
    },
  });
}

async function liveForm(id: string): Promise<FormWithCounts> {
  const form = await prisma.clinicalForm.findFirst({
    where: { id, guest: { deletedAt: null } },
    include: countsInclude,
  });
  if (!form) throw new ApiError("NOT_FOUND", "Form not found", 404);
  return form;
}

async function staysFor(guestId: string): Promise<PrefillStay[]> {
  // As the second guest in a double room, it is their stay too.
  return prisma.stay.findMany({
    where: { OR: [{ guestId }, { companionGuestId: guestId }], status: { not: "cancelled" } },
    select: { id: true, roomCode: true, status: true, checkIn: true, checkOut: true },
  });
}

// ── Reading ───────────────────────────────────────────────────────────────

export async function listGuestForms(guestId: string, roles: AppRole[]): Promise<ClinicalGuestFormsDTO> {
  // Anything read out of pre-arrival records, even just whose they are, needs
  // the permission for those records.
  const mayReadPreArrival = can(roles, "health.view");
  const guest = await prisma.guest.findFirst({
    where: { id: guestId, deletedAt: null },
    select: {
      id: true,
      fullName: true,
      uhid: true,
      phone: true,
      gender: true,
      dateOfBirth: true,
      healthProfiles: { select: { subjectName: true, complimentary: true } },
      clinicalForms: {
        include: countsInclude,
        orderBy: [{ formDate: "desc" }, { createdAt: "desc" }],
      },
    },
  });
  if (!guest) throw new ApiError("NOT_FOUND", "Guest not found", 404);

  return {
    guest: {
      id: guest.id,
      fullName: guest.fullName,
      uhid: guest.uhid,
      phone: guest.phone,
      gender: guest.gender,
      age: ageFromDob(guest.dateOfBirth),
      preArrivalCount: mayReadPreArrival ? guest.healthProfiles.filter((h) => !h.complimentary).length : 0,
      complimentaryCount: mayReadPreArrival ? guest.healthProfiles.filter((h) => h.complimentary).length : 0,
      otherPeopleOnCard: mayReadPreArrival ? otherPeopleOnCard(guest.fullName, guest.healthProfiles) : [],
    },
    forms: guest.clinicalForms.map(toSummary),
  };
}

export async function getForm(id: string, roles: AppRole[]): Promise<ClinicalFormDetailDTO> {
  const form = await liveForm(id);
  const answers = decryptAnswers(form);
  const mayReadDocs = canReadDocCategory(roles, "medical");
  const [attachments, revisions] = await Promise.all([
    mayReadDocs
      ? prisma.document.findMany({ where: { clinicalFormId: id }, orderBy: { createdAt: "asc" } })
      : null,
    prisma.clinicalFormRevision.findMany({
      where: { formId: id },
      select: { id: true, savedByName: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  return {
    ...toSummary(form),
    schemaVersion: form.schemaVersion,
    answers,
    attachments:
      attachments
        ?.filter((d) => canReadDocCategory(roles, d.category as DocCategory))
        .map((d) => ({
          id: d.id,
          filename: d.filename,
          mimeType: d.mimeType,
          sizeBytes: d.sizeBytes,
          inline: isInlineType(d.mimeType),
          createdAt: d.createdAt.toISOString(),
        })) ?? null,
    revisions: revisions.map((r) => ({
      id: r.id,
      savedByName: r.savedByName,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

// ── Creating ──────────────────────────────────────────────────────────────

/**
 * The pre-arrival record and stay a new form starts from. A record that cannot
 * be read is skipped rather than blocking the form — but never swapped for an
 * older one, which could be stale without anybody knowing. Somebody who may not
 * read pre-arrival records gets none of one copied in.
 */
async function prefillFor(
  guest: {
    id: string;
    fullName: string;
    dateOfBirth: Date | null;
    gender: string | null;
    phone: string | null;
    email: string | null;
  },
  stays: PrefillStay[],
  now: Date,
  roles: AppRole[],
) {
  const records = can(roles, "health.view")
    ? await prisma.healthProfile.findMany({
        where: { guestId: guest.id },
        // The screening form asks far more than the consultation form, so a
        // consultation record is only used when there is nothing else.
        orderBy: [{ complimentary: "asc" }, { createdAt: "desc" }],
      })
    : [];
  const own = pickOwnRecord(guest.fullName, records);

  let record: Partial<HealthRecord> | null = null;
  let fatherSpouseName: string | null = null;
  if (own) {
    try {
      const parsed = healthRecordSchema.safeParse(
        decryptJson({
          ciphertext: Buffer.from(own.encryptedData),
          iv: Buffer.from(own.iv),
          authTag: Buffer.from(own.authTag),
        }),
      );
      record = parsed.success ? parsed.data : null;
    } catch (err) {
      logger.error(
        { healthProfileId: own.id, reason: err instanceof Error ? err.name : "unknown" },
        "clinical form prefill: pre-arrival record could not be decrypted",
      );
    }
    if (own.sourceMessageId) {
      const email = await prisma.message.findUnique({
        where: { messageId: own.sourceMessageId },
        select: { subject: true, body: true },
      });
      const contact = email ? parseFormEmail(email.subject, email.body)?.contact : null;
      fatherSpouseName = contact?.fatherSpouseName ?? null;
    }
  }

  return prefillValues({
    guest,
    record,
    recordPhone: own?.subjectPhone ?? null,
    recordName: own?.subjectName ?? null,
    fatherSpouseName,
    stay: pickStay(stays, now),
    now,
  });
}

export async function createForm(
  input: { guestId: string; formType: string; source: ClinicalFormSourceValue; formDate?: string },
  actor: AuthContext,
): Promise<ClinicalFormSummaryDTO> {
  const def = definitionFor(input.formType);
  const guest = await prisma.guest.findFirst({
    where: { id: input.guestId, deletedAt: null },
    select: { id: true, fullName: true, dateOfBirth: true, gender: true, phone: true, email: true },
  });
  if (!guest) throw new ApiError("NOT_FOUND", "Guest not found", 404);

  const now = new Date();
  const today = istDate(now);
  const stays = await staysFor(guest.id);

  let answers: ClinicalAnswers = {};
  let formDate = today;
  if (input.source === "scan") {
    // The paper is the record: no answers, and the date written on it.
    if (!input.formDate || !isDateString(input.formDate)) {
      throw new ApiError("VALIDATION_ERROR", "Give the date written on the scanned form.", 400);
    }
    if (input.formDate > today) {
      throw new ApiError("VALIDATION_ERROR", "The date on a scanned form cannot be in the future.", 400);
    }
    formDate = input.formDate;
  } else {
    const parsed = parseAnswers(def, prefilledAnswers(def, await prefillFor(guest, stays, now, actor.roles)));
    if (!parsed.ok) {
      // Only reachable if prefill and validation disagree — a bug, and better
      // a blank form than one that can never be saved.
      logger.error({ guestId: guest.id, formType: def.type }, "clinical form prefill failed validation");
    }
    answers = parsed.ok ? parsed.answers : {};
    formDate = formDateFromAnswers(def, answers, today);
  }

  const created = await prisma.clinicalForm.create({
    data: {
      guestId: guest.id,
      stayId: stayForDate(stays, formDate)?.id ?? null,
      formType: def.type,
      formDate: toDbDate(formDate),
      source: input.source,
      schemaVersion: def.version,
      ...encryptedColumns(answers),
      createdBySub: actor.sub,
      createdByName: actor.name,
      updatedBySub: actor.sub,
      updatedByName: actor.name,
    },
    include: countsInclude,
  });
  await logActivity(prisma, actor, "clinical_form_created", created);
  return toSummary(created);
}

// ── Changing ──────────────────────────────────────────────────────────────

/** The version the client loaded must still be the one stored. */
function assertFresh(form: ClinicalForm, expectedUpdatedAt: string): void {
  if (form.updatedAt.toISOString() !== expectedUpdatedAt) throw stale();
}

/**
 * Write over a form, only if nobody has written since it was read, optionally
 * keeping what it said before. The conditional update comes first: it locks the
 * row, so the revision is stored only for the write that actually happens.
 */
async function writeForm(
  form: ClinicalForm,
  data: Prisma.ClinicalFormUncheckedUpdateManyInput,
  opts: { keepPrevious: boolean; actor: AuthContext; action: ClinicalActivity },
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.clinicalForm.updateMany({
      where: { id: form.id, updatedAt: form.updatedAt },
      data: {
        ...data,
        updatedBySub: opts.actor.sub,
        updatedByName: opts.actor.name,
        // Strictly later than the version replaced, even within a millisecond.
        updatedAt: new Date(Math.max(Date.now(), form.updatedAt.getTime() + 1)),
      },
    });
    if (count !== 1) throw stale();
    if (opts.keepPrevious) {
      await tx.clinicalFormRevision.create({
        data: {
          formId: form.id,
          // The stored ciphertext as it was — no need to decrypt and re-encrypt.
          encryptedData: form.encryptedData,
          iv: form.iv,
          authTag: form.authTag,
          // Who made the change that replaced these answers.
          savedBySub: opts.actor.sub,
          savedByName: opts.actor.name,
        },
      });
    }
    await logActivity(tx, opts.actor, opts.action, form);
  });
}

export async function saveForm(
  id: string,
  input: { answers: unknown; expectedUpdatedAt: string },
  actor: AuthContext,
): Promise<ClinicalFormDetailDTO> {
  const form = await liveForm(id);
  if (form.source === "scan") {
    throw new ApiError("VALIDATION_ERROR", "A scanned form has no fields to fill in.", 400);
  }
  const def = definitionFor(form.formType);
  const parsed = parseAnswers(def, input.answers);
  if (!parsed.ok) throw new ApiError("VALIDATION_ERROR", parsed.message, 400);
  assertFresh(form, input.expectedUpdatedAt);
  // Before anything is written: what cannot be read must not be replaced.
  const previous = decryptAnswers(form);

  if (stableStringify(previous) !== stableStringify(parsed.answers)) {
    const before = dateOnly(form.formDate);
    const formDate = formDateFromAnswers(def, parsed.answers, before);
    await writeForm(
      form,
      {
        ...encryptedColumns(parsed.answers),
        formDate: toDbDate(formDate),
        ...(formDate !== before
          ? { stayId: stayForDate(await staysFor(form.guestId), formDate)?.id ?? null }
          : {}),
        schemaVersion: def.version,
      },
      { keepPrevious: form.status === "completed", actor, action: "clinical_form_updated" },
    );
  }
  return getForm(id, actor.roles);
}

export async function setFormStatus(
  id: string,
  input: { action: "complete" | "reopen"; expectedUpdatedAt: string },
  actor: AuthContext,
): Promise<ClinicalFormDetailDTO> {
  const form = await liveForm(id);
  assertFresh(form, input.expectedUpdatedAt);
  const answers = decryptAnswers(form); // nobody signs off, or reopens, a record that cannot be read

  if (input.action === "complete") {
    if (form.status === "completed") {
      throw new ApiError("CONFLICT", "This form is already completed.", 409);
    }
    if (form.source === "scan" && form._count.attachments === 0) {
      throw new ApiError("VALIDATION_ERROR", "Attach the scanned pages before completing this form.", 400);
    }
    await writeForm(
      form,
      { status: "completed", completedAt: new Date(), completedByName: actor.name },
      { keepPrevious: false, actor, action: "clinical_form_completed" },
    );
    // The admission form is filled when the guest arrives, so completing it is
    // an arrival: it issues their UHID, dated by the admission date written.
    const admitted = answers.dateOfAdmission;
    if (form.formType === "guest_admission" && typeof admitted === "string" && isDateString(admitted)) {
      const arrivedAt = new Date(`${admitted}T12:00:00+05:30`);
      if (!isFutureArrival(arrivedAt)) {
        await issueUhidsOnArrival([form.guestId], arrivedAt, { sub: actor.sub, role: actor.roles[0] ?? "DOCTOR", name: actor.name });
      }
    }
  } else {
    if (form.status !== "completed") {
      throw new ApiError("CONFLICT", "Only a completed form can be reopened.", 409);
    }
    await writeForm(
      form,
      { status: "draft", completedAt: null, completedByName: null },
      { keepPrevious: true, actor, action: "clinical_form_reopened" },
    );
  }
  return getForm(id, actor.roles);
}

/**
 * Delete a form. A draft that was never completed is anyone's with clinical.edit
 * to delete; one that has been completed — even if reopened since, or deleting
 * would be one click further away — needs an Administrator who says so.
 *
 * Attached files are NOT deleted: they stay in the guest's documents (the
 * database unlinks them), where deleting a document is already Admin-only.
 */
export async function deleteForm(
  id: string,
  opts: { confirmCompleted: boolean },
  actor: AuthContext,
): Promise<void> {
  const form = await liveForm(id);
  if (toSummary(form).everCompleted) {
    if (!isAdmin(actor.roles)) {
      throw new ApiError(
        "FORBIDDEN",
        "This form has been completed and is part of the medical record. Only an Administrator can delete it.",
        403,
      );
    }
    if (!opts.confirmCompleted) {
      throw new ApiError("CONFIRM_REQUIRED", "Confirm that you want to delete a completed medical record.", 400);
    }
  }
  await prisma.$transaction(async (tx) => {
    // Conditional, so a draft completed while the confirm box was open survives.
    const { count } = await tx.clinicalForm.deleteMany({ where: { id, updatedAt: form.updatedAt } });
    if (count !== 1) throw stale();
    await logActivity(tx, actor, "clinical_form_deleted", form);
  });
}

// ── Attachments ───────────────────────────────────────────────────────────

/**
 * May this upload be filed against a clinical form? Checked by the upload
 * confirm route on top of its own document rules: the form must belong to the
 * guest the upload was signed for, and the file must be a medical document so
 * documents.medical governs who reads it.
 */
export async function assertAttachableToForm(
  input: { clinicalFormId: string; guestId: string | null; enquiryId: string | null; category: string },
  roles: AppRole[],
): Promise<void> {
  if (!can(roles, "clinical.edit")) {
    throw new ApiError("FORBIDDEN", "Missing permission: clinical.edit", 403);
  }
  if (input.category !== "medical" || !input.guestId || input.enquiryId) {
    throw new ApiError("VALIDATION_ERROR", "A clinical form attachment is a medical file on the guest.", 400);
  }
  const form = await prisma.clinicalForm.findFirst({
    where: { id: input.clinicalFormId, guestId: input.guestId, guest: { deletedAt: null } },
    select: { id: true },
  });
  if (!form) throw new ApiError("NOT_FOUND", "Form not found for this guest", 404);
}
