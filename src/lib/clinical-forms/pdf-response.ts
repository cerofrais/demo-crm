import { NextResponse } from "next/server";

/** "<UHID or guest name> - <form title> - <date>.pdf", safe for any filesystem. */
export function clinicalPdfFilename(parts: readonly (string | null | undefined)[]): string {
  const clean = parts
    .map((p) =>
      (p ?? "")
        .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 80)
        .trim(),
    )
    .filter(Boolean);
  return `${clean.join(" - ") || "clinical-form"}.pdf`;
}

/** A header value for any name: a plain fallback, and the real one for
 *  browsers that read RFC 5987 (all current ones). */
export function contentDisposition(kind: "inline" | "attachment", filename: string): string {
  const ascii = filename
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(filename.toWellFormed?.() ?? filename).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/** A health record on its way to a browser: never cached anywhere. */
export function pdfResponse(pdf: Uint8Array, filename: string, download: boolean): NextResponse {
  return new NextResponse(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": contentDisposition(download ? "attachment" : "inline", filename),
      "Cache-Control": "private, no-store, max-age=0",
    },
  });
}
