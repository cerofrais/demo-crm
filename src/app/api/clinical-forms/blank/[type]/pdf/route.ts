import { NextRequest } from "next/server";
import { ApiError, handle, requirePermission } from "@/lib/api";
import { clinicalFormDefinition } from "@/lib/clinical-forms/definitions";
import { renderClinicalFormPdf } from "@/lib/clinical-forms/pdf";
import { clinicalPdfFilename, pdfResponse } from "@/lib/clinical-forms/pdf-response";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/clinical-forms/blank/:type/pdf — an empty form, to fill in by hand. */
export async function GET(req: NextRequest, { params }: { params: { type: string } }) {
  return handle(async () => {
    await requirePermission("clinical.view");
    const definition = clinicalFormDefinition(params.type);
    if (!definition) throw new ApiError("NOT_FOUND", "Unknown clinical form type.", 404);
    const pdf = await renderClinicalFormPdf(definition.type, {}, { guestName: "", uhid: null });
    return pdfResponse(pdf, clinicalPdfFilename([definition.title, "blank"]), req.nextUrl.searchParams.get("download") === "1");
  });
}
