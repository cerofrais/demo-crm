import { NextRequest, NextResponse } from "next/server";
import { handle, requirePermission } from "@/lib/api";
import { buildInvoice } from "@/lib/stays";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/stays/:id/invoice — the invoice PDF, drawn from the stay as it is
 * right now. The first call allocates the invoice number.
 */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const result = await handle(async () => {
    await requirePermission("rooms.manage");
    const { pdf, doc } = await buildInvoice(params.id);
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="Invoice-${doc.number.replace(/\//g, "-")}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  });
  return result;
}
