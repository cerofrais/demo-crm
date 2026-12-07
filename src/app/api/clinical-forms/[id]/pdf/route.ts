import { NextRequest } from "next/server";
import { ApiError, handle, requirePermission } from "@/lib/api";
import { clinicalFormDefinition, type ClinicalAnswers } from "@/lib/clinical-forms/definitions";
import { renderClinicalFormPdf } from "@/lib/clinical-forms/pdf";
import { clinicalPdfFilename, pdfResponse } from "@/lib/clinical-forms/pdf-response";
import { decryptJson } from "@/lib/crypto";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/clinical-forms/:id/pdf — a filled form on the retreat's own paper
 * form, shown in the browser, or saved to disk with ?download=1.
 *
 * Nothing from the answers is ever logged — not even through an error object,
 * whose message can quote what failed to parse.
 */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("clinical.view");

    const form = await prisma.clinicalForm.findUnique({
      where: { id: params.id },
      select: {
        id: true,
        guestId: true,
        formType: true,
        formDate: true,
        source: true,
        encryptedData: true,
        iv: true,
        authTag: true,
        guest: { select: { fullName: true, uhid: true, deletedAt: true } },
      },
    });
    if (!form || form.guest.deletedAt) throw new ApiError("NOT_FOUND", "Clinical form not found.", 404);
    if (form.source === "scan") {
      throw new ApiError(
        "NO_PRINTABLE_FORM",
        "This entry is a scan of a handwritten form, so there is nothing to generate. Open its attachments to view or print it.",
        404,
      );
    }
    const definition = clinicalFormDefinition(form.formType);
    if (!definition) throw new ApiError("UNKNOWN_FORM_TYPE", "This kind of form cannot be printed.", 422);

    // A record that cannot be read must be an error. A blank form here would
    // look like a form on which nothing was recorded.
    let answers: unknown;
    try {
      answers = decryptJson({
        ciphertext: Buffer.from(form.encryptedData),
        iv: Buffer.from(form.iv),
        authTag: Buffer.from(form.authTag),
      });
    } catch {
      answers = undefined;
    }
    if (typeof answers !== "object" || answers === null || Array.isArray(answers)) {
      logger.error({ clinicalFormId: form.id }, "clinical form decrypt failed");
      throw new ApiError("DECRYPT_FAILED", "Could not decrypt this clinical form (check HEALTH_ENCRYPTION_KEY).", 500);
    }

    let pdf: Uint8Array;
    try {
      pdf = await renderClinicalFormPdf(definition.type, answers as ClinicalAnswers, {
        guestName: form.guest.fullName,
        uhid: form.guest.uhid,
      });
    } catch (err) {
      logger.error(
        { clinicalFormId: form.id, formType: definition.type, errorName: err instanceof Error ? err.name : typeof err },
        "clinical form PDF failed",
      );
      throw new ApiError("PDF_FAILED", "Could not create the PDF for this form.", 500);
    }

    // Shown or saved, the whole record leaves the CRM (the browser's viewer
    // prints and saves it), so both are recorded: who, which form, never what.
    await prisma.activity.create({
      data: {
        guestId: form.guestId,
        actorSub: ctx.sub,
        actorRole: ctx.roles[0] ?? "DOCTOR",
        actorName: ctx.name,
        actionType: "clinical_form_download",
        metadata: { clinicalFormId: form.id, formType: definition.type },
      },
    });

    const filename = clinicalPdfFilename([
      form.guest.uhid || form.guest.fullName,
      definition.title,
      form.formDate.toISOString().slice(0, 10),
    ]);
    return pdfResponse(pdf, filename, req.nextUrl.searchParams.get("download") === "1");
  });
}
