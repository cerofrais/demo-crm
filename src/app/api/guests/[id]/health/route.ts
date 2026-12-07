import { NextRequest } from "next/server";
import { handle, ok, requireSession, ApiError } from "@/lib/api";
import { can } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { encryptJson, decryptJson } from "@/lib/crypto";
import {
  healthRecordSchema,
  emptyHealthRecord,
  isFrozenRecord,
  carePlanOf,
  changedOutsideCarePlan,
  type HealthRecord,
  type FormEmail,
} from "@/lib/health";
import { parseFormEmail, formContactDetails } from "@/lib/medical-form-parser";
import { logger } from "@/lib/logger";
import { unflagIfNoLongerDuplicate } from "@/lib/health-ingest";

export const dynamic = "force-dynamic";

/**
 * Encrypted health profiles (DPDP-sensitive). Only ADMIN/DOCTOR hold the
 * `health.view` permission for reading and `health.edit` for writing — they
 * are separate so a read-only role can be shown a record without being able
 * to replace or delete one. The plaintext
 * never leaves these handlers — it's AES-256-GCM encrypted at rest and the
 * Activity log records *that* a change happened, never the contents.
 *
 * A guest can have SEVERAL records: one per form, because a family shares a
 * phone number and Guest.phone is unique (see HealthProfile's own note). PUT
 * and DELETE therefore address a record by `?recordId=`, and only fall back to
 * "the one pre-arrival record" when there is exactly one to be unambiguous
 * about. Guessing which of a family's records to overwrite is precisely the
 * bug this shape exists to prevent. A complimentary consultation record is
 * only ever written by its id.
 *
 * A pre-arrival record that came by email is frozen (see isFrozenRecord): PUT
 * changes its care plan and nothing else.
 */

/** Decrypt one row into a record, never throwing — a legacy blob that no
 *  longer matches the schema comes back empty and flagged instead. */
function decodeProfile(profile: {
  id: string;
  subjectName: string | null;
  hasDuplicate: boolean;
  complimentary: boolean;
  updatedAt: Date;
  encryptedData: Uint8Array;
  iv: Uint8Array;
  authTag: Uint8Array;
}): {
  id: string;
  subjectName: string | null;
  hasDuplicate: boolean;
  complimentary: boolean;
  updatedAt: string;
  record: HealthRecord;
  schemaMismatch: boolean;
  decryptFailed: boolean;
} {
  let decrypted: unknown;
  try {
    decrypted = decryptJson({
      ciphertext: Buffer.from(profile.encryptedData),
      iv: Buffer.from(profile.iv),
      authTag: Buffer.from(profile.authTag),
    });
  } catch (err) {
    logger.error({ err, healthProfileId: profile.id }, "health decrypt failed");
    return {
      id: profile.id,
      subjectName: profile.subjectName,
      hasDuplicate: profile.hasDuplicate,
      complimentary: profile.complimentary,
      updatedAt: profile.updatedAt.toISOString(),
      record: emptyHealthRecord(),
      schemaMismatch: false,
      decryptFailed: true,
    };
  }
  const parsed = healthRecordSchema.safeParse(decrypted);
  if (!parsed.success) {
    logger.warn(
      { healthProfileId: profile.id },
      "health record shape outdated — returning empty editable record",
    );
  }
  return {
    id: profile.id,
    subjectName: profile.subjectName,
    hasDuplicate: profile.hasDuplicate,
    complimentary: profile.complimentary,
    updatedAt: profile.updatedAt.toISOString(),
    record: parsed.success ? parsed.data : emptyHealthRecord(),
    schemaMismatch: !parsed.success,
    decryptFailed: false,
  };
}

/**
 * Resolve which record a write targets.
 *
 * `recordId` wins. With none, exactly one pre-arrival record is unambiguous and
 * zero means "create". More than one and we refuse rather than pick: overwriting
 * a sibling's medical history because the caller did not say which is the
 * failure this whole model was reshaped to avoid.
 */
async function resolveTargetRecord(
  guestId: string,
  recordId: string | null,
): Promise<{ id: string } | null> {
  if (recordId) {
    const byId = await prisma.healthProfile.findFirst({
      where: { id: recordId, guestId },
      select: { id: true },
    });
    if (!byId) throw new ApiError("NOT_FOUND", "Pre-arrival record not found for this guest", 404);
    return byId;
  }
  const all = await prisma.healthProfile.findMany({
    where: { guestId, complimentary: false },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
  if (all.length === 0) return null;
  if (all.length === 1) return all[0];
  throw new ApiError(
    "AMBIGUOUS_RECORD",
    "This guest has more than one pre-arrival record — say which one with ?recordId=.",
    400,
  );
}

/** The form emails behind the frozen records, by Message-ID. */
async function formEmails(
  profiles: { complimentary: boolean; sourceMessageId: string | null }[],
): Promise<Map<string, FormEmail>> {
  const ids = profiles.filter(isFrozenRecord).map((p) => p.sourceMessageId as string);
  if (!ids.length) return new Map();
  const messages = await prisma.message.findMany({
    where: { messageId: { in: ids } },
    select: { messageId: true, subject: true, body: true, createdAt: true },
  });
  return new Map(
    messages.map((m) => {
      const form = parseFormEmail(m.subject, m.body);
      return [
        m.messageId as string,
        {
          subject: m.subject,
          receivedAt: m.createdAt.toISOString(),
          text: m.body,
          details: form ? formContactDetails(form.contact) : [],
        },
      ];
    }),
  );
}

// GET /api/guests/:id/health — every record this guest has, decrypted
export async function GET(
  _req: Request,
  { params }: { params: { id: string } },
) {
  return handle(async () => {
    const ctx = await requireSession();
    if (!can(ctx.roles, "health.view")) {
      throw new ApiError("FORBIDDEN", "Pre-arrival records are Doctor/Admin only", 403);
    }
    const profiles = await prisma.healthProfile.findMany({
      where: { guestId: params.id },
      orderBy: { createdAt: "asc" },
    });

    const emails = await formEmails(profiles);
    const records = profiles.map((p) => ({
      ...decodeProfile(p),
      frozen: isFrozenRecord(p),
      formEmail: (p.sourceMessageId && emails.get(p.sourceMessageId)) || null,
    }));
    // A decrypt failure is a real key/integrity problem and must not be
    // quietly rendered as an empty record the doctor might then save over.
    if (records.length && records.every((r) => r.decryptFailed)) {
      throw new ApiError(
        "DECRYPT_FAILED",
        "Could not decrypt the pre-arrival record (check HEALTH_ENCRYPTION_KEY).",
        500,
      );
    }

    const first = records.find((r) => !r.complimentary);
    return ok({
      records: records.map(({ decryptFailed: _ignored, ...r }) => r),
      // Kept for callers that predate multiple records per guest; always the
      // first pre-arrival record, the one a write with no recordId lands on.
      exists: Boolean(first),
      record: first?.record ?? emptyHealthRecord(),
      updatedAt: first?.updatedAt ?? null,
      schemaMismatch: first?.schemaMismatch ?? false,
    });
  });
}

// PUT /api/guests/:id/health — validate, encrypt, upsert
export async function PUT(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  return handle(async () => {
    const ctx = await requireSession();
    // Writing is a separate permission from reading: Viewer can open a record
    // but must not be able to replace one. These used to share health.view.
    if (!can(ctx.roles, "health.edit")) {
      throw new ApiError("FORBIDDEN", "Editing pre-arrival records is Doctor/Admin only", 403);
    }

    const guest = await prisma.guest.findFirst({
      where: { id: params.id, deletedAt: null },
      select: { id: true },
    });
    if (!guest) throw new ApiError("NOT_FOUND", "Guest not found", 404);

    // Guard against silently overwriting a legacy record that no longer matches
    // the schema. In that case GET returns an EMPTY editable record (schemaMismatch),
    // so a naive Save would replace the old encrypted blob with blank defaults and
    // there is no versioning. Refuse unless the client explicitly acknowledges.
    const recordId = req.nextUrl.searchParams.get("recordId");
    const target = await resolveTargetRecord(params.id, recordId);
    const existing = target
      ? await prisma.healthProfile.findUnique({ where: { id: target.id } })
      : null;
    const frozen = existing ? isFrozenRecord(existing) : false;
    let stored: unknown;
    let storedRecord: HealthRecord | null = null;
    if (existing) {
      try {
        stored = decryptJson({
          ciphertext: Buffer.from(existing.encryptedData),
          iv: Buffer.from(existing.iv),
          authTag: Buffer.from(existing.authTag),
        });
        const parsed = healthRecordSchema.safeParse(stored);
        storedRecord = parsed.success ? parsed.data : null;
      } catch {
        storedRecord = null;
      }
      if (!storedRecord) {
        // Replacing a frozen record is never on offer, acknowledged or not.
        if (frozen) {
          throw new ApiError(
            "RECORD_FROZEN",
            "This record was received by email and cannot be read by the editor, so it cannot be changed.",
            409,
          );
        }
        if (req.nextUrl.searchParams.get("acknowledgeSchemaMismatch") !== "true") {
          throw new ApiError(
            "SCHEMA_MIGRATION_REQUIRED",
            "This pre-arrival record was saved in an older format. Review it and confirm before replacing it.",
            409,
          );
        }
      }
    }

    const record = healthRecordSchema.parse(await req.json());
    // Refused rather than quietly dropped: "saved" must not be said of a change
    // that was thrown away.
    if (frozen && changedOutsideCarePlan(storedRecord!, record).length) {
      throw new ApiError(
        "RECORD_FROZEN",
        "Only the care plan can be changed on a record received by email. Reload the page and try again.",
        409,
      );
    }
    const blob = encryptJson(frozen ? { ...(stored as object), ...carePlanOf(record) } : record);

    // Update the record we resolved above, or start a doctor-entered one.
    // A record created here has no subject: it is about the guest, unlike a
    // form submission which names whoever it was filled in for.
    const saved = target
      ? await prisma.healthProfile.update({
          where: { id: target.id },
          data: { encryptedData: blob.ciphertext, iv: blob.iv, authTag: blob.authTag },
          select: { id: true },
        })
      : await prisma.healthProfile.create({
          data: {
            guestId: params.id,
            encryptedData: blob.ciphertext,
            iv: blob.iv,
            authTag: blob.authTag,
          },
          select: { id: true },
        });

    await prisma.activity.create({
      data: {
        guestId: params.id,
        actorSub: ctx.sub,
        actorRole: ctx.roles[0] ?? "DOCTOR",
        actorName: ctx.name,
        actionType: "health_update",
        metadata: { healthProfileId: saved.id }, // never log health contents
      },
    });

    return ok({ saved: true, recordId: saved.id, updatedAt: new Date().toISOString() });
  });
}

// DELETE /api/guests/:id/health — remove one encrypted health record
export async function DELETE(
  _req: NextRequest,
  { params }: { params: { id: string } },
) {
  return handle(async () => {
    const ctx = await requireSession();
    if (!can(ctx.roles, "health.edit")) {
      throw new ApiError("FORBIDDEN", "Deleting pre-arrival records is Doctor/Admin only", 403);
    }

    const target = await resolveTargetRecord(params.id, _req.nextUrl.searchParams.get("recordId"));
    if (!target) return ok({ deleted: false });

    const removed = await prisma.healthProfile.delete({
      where: { id: target.id },
      select: { subjectName: true, subjectPhone: true, complimentary: true },
    });
    // Deleting one of a duplicate pair may leave the survivor alone, in which
    // case its flag is now a lie. Recomputed rather than left stale.
    await unflagIfNoLongerDuplicate(removed.subjectName, removed.subjectPhone, removed.complimentary);

    await prisma.activity.create({
      data: {
        guestId: params.id,
        actorSub: ctx.sub,
        actorRole: ctx.roles[0] ?? "DOCTOR",
        actorName: ctx.name,
        actionType: "health_deleted",
        metadata: {}, // never log health contents
      },
    });

    return ok({ deleted: true });
  });
}
