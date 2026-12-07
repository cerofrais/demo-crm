/**
 * The invoice as a PDF, drawn with pdf-lib.
 *
 * pdf-lib rather than a headless browser: it is pure JavaScript, needs no
 * Chromium in the container, and embeds the standard fonts itself. The
 * standard fonts have no ₹ glyph, so amounts are written "INR 1,234.00".
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { type InvoiceTotals, PAYMENT_STATE_LABELS, inr, istDate } from "./stay-billing";

export interface InvoiceDocument {
  number: string;
  issuedAt: Date;
  seller: {
    legalName: string;
    addressLines: string;
    gstin: string;
    stateName: string;
    sacCode: string;
    gstRatePct: number;
    bankDetails: string;
    footerNote: string;
  };
  buyer: { name: string; email: string | null; phone: string | null; city: string | null };
  stay: {
    roomCode: string;
    roomCategory: string;
    occupancy: string;
    companionName: string | null;
    checkIn: Date;
    checkOut: Date;
    nights: number;
  };
  totals: InvoiceTotals;
  payments: { paidAt: Date; method: string; amountPaise: number; reference: string | null }[];
}

const GREEN = rgb(0.157, 0.357, 0.282);
const INK = rgb(0.11, 0.16, 0.14);
const MUTED = rgb(0.45, 0.5, 0.47);
const LINE = rgb(0.86, 0.87, 0.84);

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 44;

const fmtDate = (d: Date) =>
  d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
const fmtDateTime = (d: Date) =>
  d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });

/**
 * The standard fonts only draw WinAnsi characters and throw on anything else —
 * "Trē" would abort the whole invoice. Strip diacritics (ē → e) and turn what
 * still cannot be drawn into "?", so an unusual name costs a character, not
 * the invoice.
 */
export function pdfSafe(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\r\n]+/g, " ")
    .replace(/[^\x20-\x7e\xa0-\xff]/g, "?");
}

/** Break text to a width; a single very long word is left to overflow rather than loop. */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    const words = pdfSafe(para).split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.push("");
      continue;
    }
    let line = "";
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(next, size) <= width || !line) line = next;
      else {
        out.push(line);
        line = w;
      }
    }
    out.push(line);
  }
  return out;
}

export async function renderInvoicePdf(inv: InvoiceDocument): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Invoice ${inv.number}`);
  pdf.setProducer("Trē Wellness CRM");
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  let page: PDFPage = pdf.addPage(A4);
  const W = A4[0];
  const right = W - MARGIN;
  let y = A4[1] - MARGIN;

  const text = (s: string, x: number, yy: number, size = 9.5, font = regular, color = INK) =>
    page.drawText(pdfSafe(s), { x, y: yy, size, font, color });
  const textRight = (s: string, xr: number, yy: number, size = 9.5, font = regular, color = INK) => {
    const safe = pdfSafe(s);
    page.drawText(safe, { x: xr - font.widthOfTextAtSize(safe, size), y: yy, size, font, color });
  };
  const rule = (yy: number) =>
    page.drawLine({ start: { x: MARGIN, y: yy }, end: { x: right, y: yy }, thickness: 0.6, color: LINE });
  const ensure = (needed: number) => {
    if (y - needed < MARGIN + 40) {
      page = pdf.addPage(A4);
      y = A4[1] - MARGIN;
    }
  };

  // Header: seller on the left, the word INVOICE on the right.
  text(inv.seller.legalName || "Trē Wellness", MARGIN, y, 16, bold, GREEN);
  textRight("INVOICE", right, y, 18, bold, GREEN);
  y -= 16;
  for (const l of wrap(inv.seller.addressLines, regular, 9, 270)) {
    text(l, MARGIN, y, 9, regular, MUTED);
    y -= 12;
  }
  if (inv.seller.gstin) {
    text(`GSTIN: ${inv.seller.gstin}`, MARGIN, y, 9, regular, MUTED);
    y -= 12;
  }
  const metaTop = A4[1] - MARGIN - 16;
  textRight(`No. ${inv.number}`, right, metaTop, 10, bold);
  textRight(`Date: ${fmtDate(inv.issuedAt)}`, right, metaTop - 14, 9.5, regular, MUTED);
  textRight(PAYMENT_STATE_LABELS[inv.totals.state], right, metaTop - 28, 9.5, bold, inv.totals.state === "paid" || inv.totals.state === "complimentary" ? GREEN : INK);
  // The meta block on the right can be taller than a short seller address.
  y = Math.min(y - 10, metaTop - 44);
  rule(y);
  y -= 18;

  // Bill to / stay details, side by side.
  text("BILLED TO", MARGIN, y, 8, bold, MUTED);
  text("STAY", 320, y, 8, bold, MUTED);
  y -= 14;
  const leftTop = y;
  text(inv.buyer.name, MARGIN, y, 11, bold);
  y -= 14;
  for (const s of [inv.buyer.email, inv.buyer.phone, inv.buyer.city].filter((v): v is string => !!v)) {
    text(s, MARGIN, y, 9.5, regular, MUTED);
    y -= 12;
  }
  let ry = leftTop;
  const kv = (k: string, v: string) => {
    text(k, 320, ry, 9.5, regular, MUTED);
    text(v, 390, ry, 9.5, regular);
    ry -= 13;
  };
  kv("Room", `${inv.stay.roomCode} · ${inv.stay.roomCategory}`);
  kv("Occupancy", inv.stay.occupancy + (inv.stay.companionName ? ` (with ${inv.stay.companionName})` : ""));
  kv("Check-in", fmtDateTime(inv.stay.checkIn));
  kv("Check-out", fmtDateTime(inv.stay.checkOut));
  kv("Nights", String(inv.stay.nights));
  y = Math.min(y, ry) - 14;

  // Line items.
  const colQty = 340;
  const colRate = 430;
  rule(y + 4);
  y -= 8;
  text("DESCRIPTION", MARGIN, y, 8, bold, MUTED);
  textRight("QTY", colQty + 20, y, 8, bold, MUTED);
  textRight("RATE", colRate + 20, y, 8, bold, MUTED);
  textRight("AMOUNT", right, y, 8, bold, MUTED);
  y -= 6;
  rule(y);
  y -= 16;
  for (const l of inv.totals.lines) {
    ensure(24);
    const desc = wrap(l.description, regular, 9.5, 270);
    text(desc[0], MARGIN, y);
    if (l.quantity !== null) textRight(String(l.quantity), colQty + 20, y);
    if (l.ratePaise !== null) textRight(inr(l.ratePaise), colRate + 20, y);
    textRight(inr(l.amountPaise), right, y);
    y -= 13;
    for (const extra of desc.slice(1)) {
      text(extra, MARGIN, y, 9.5, regular, MUTED);
      y -= 12;
    }
    y -= 3;
  }
  if (inv.seller.sacCode) {
    text(`SAC ${inv.seller.sacCode}`, MARGIN, y, 8.5, regular, MUTED);
    y -= 10;
  }
  y -= 4;
  rule(y + 6);
  y -= 8;

  // Totals.
  const totalRow = (label: string, value: string, strong = false) => {
    ensure(20);
    text(label, 330, y, strong ? 11 : 9.5, strong ? bold : regular, strong ? INK : MUTED);
    textRight(value, right, y, strong ? 11 : 9.5, strong ? bold : regular);
    y -= strong ? 18 : 14;
  };
  totalRow("Taxable amount", inr(inv.totals.taxablePaise));
  if (inv.seller.gstRatePct > 0) {
    const half = Math.round(inv.totals.taxPaise / 2);
    totalRow(`CGST @ ${inv.seller.gstRatePct / 2}%`, inr(half));
    totalRow(`SGST @ ${inv.seller.gstRatePct / 2}%`, inr(inv.totals.taxPaise - half));
  }
  totalRow("Total", inr(inv.totals.totalPaise), true);
  if (inv.totals.paidPaise > 0) totalRow("Received", inr(inv.totals.paidPaise));
  totalRow("Balance due", inr(inv.totals.balancePaise), true);

  // Payments received.
  if (inv.payments.length) {
    y -= 6;
    ensure(30 + inv.payments.length * 13);
    text("PAYMENTS RECEIVED", MARGIN, y, 8, bold, MUTED);
    y -= 13;
    for (const p of inv.payments) {
      ensure(14);
      text(`${fmtDate(p.paidAt)} · ${p.method}${p.reference ? ` · ${p.reference}` : ""}`, MARGIN, y, 9, regular, MUTED);
      textRight(inr(p.amountPaise), 330 + 120, y, 9);
      y -= 12;
    }
  }

  // Bank details and footer.
  if (inv.seller.bankDetails.trim()) {
    y -= 10;
    ensure(30 + inv.seller.bankDetails.split("\n").length * 12);
    text("BANK DETAILS", MARGIN, y, 8, bold, MUTED);
    y -= 13;
    for (const l of wrap(inv.seller.bankDetails, regular, 9, right - MARGIN)) {
      text(l, MARGIN, y, 9);
      y -= 12;
    }
  }
  if (inv.seller.footerNote.trim()) {
    y -= 8;
    for (const l of wrap(inv.seller.footerNote, regular, 8.5, right - MARGIN)) {
      ensure(12);
      text(l, MARGIN, y, 8.5, regular, MUTED);
      y -= 11;
    }
  }
  text(`Generated ${istDate(new Date())}`, MARGIN, MARGIN - 10, 7.5, regular, MUTED);

  return Buffer.from(await pdf.save());
}
