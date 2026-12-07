import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { renderInvoicePdf, pdfSafe, type InvoiceDocument } from "./invoice-pdf";
import { computeInvoice, fromIst } from "./stay-billing";

const doc = (over: Partial<InvoiceDocument> = {}): InvoiceDocument => ({
  number: "TRE/2026-27/0001",
  issuedAt: fromIst("2026-11-20", "10:00"),
  seller: {
    legalName: "Trē Wellness Pvt Ltd",
    addressLines: "Plot 1, Some Road\nVijayawada, Andhra Pradesh",
    gstin: "37ABCDE1234F1Z5",
    stateName: "Andhra Pradesh",
    sacCode: "996311",
    gstRatePct: 12,
    bankDetails: "Bank: Example Bank\nA/c: 000000000",
    footerNote: "Thank you for choosing Trē Wellness.",
  },
  buyer: { name: "Sandeep G", email: "a@example.com", phone: "+917569479483", city: "Vijayawada" },
  stay: {
    roomCode: "A1",
    roomCategory: "Executive",
    occupancy: "Double",
    companionName: "Amulya V",
    checkIn: fromIst("2026-11-20", "14:00"),
    checkOut: fromIst("2026-11-25", "11:00"),
    nights: 5,
  },
  totals: computeInvoice({
    nights: 5,
    ratePerNightPaise: 800_000,
    discountPct: 0,
    extras: [{ description: "Airport pickup", amountPaise: 200_000 }],
    gstRatePct: 12,
    paidPaise: 1_000_000,
  }),
  payments: [{ paidAt: fromIst("2026-11-15", "12:00"), method: "UPI", amountPaise: 1_000_000, reference: "TXN123" }],
  ...over,
});

describe("pdfSafe", () => {
  it("drops diacritics and unprintable characters instead of throwing later", () => {
    expect(pdfSafe("Trē Wellness")).toBe("Tre Wellness");
    expect(pdfSafe("సందీప్")).toMatch(/^\?+$/);
    expect(pdfSafe("a\nb")).toBe("a b");
  });
});

describe("renderInvoicePdf", () => {
  it("produces a PDF", async () => {
    const buf = await renderInvoicePdf(doc());
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(1500);
  });

  it("does not fail on a name it cannot draw", async () => {
    const buf = await renderInvoicePdf(doc({ buyer: { name: "సందీప్ Gaddé", email: null, phone: null, city: null } }));
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("copes with no tax, no payments and no bank details", async () => {
    const d = doc();
    d.seller = { ...d.seller, gstRatePct: 0, bankDetails: "", footerNote: "" };
    d.payments = [];
    d.totals = computeInvoice({ nights: 1, ratePerNightPaise: 500_000, discountPct: 0, extras: [], gstRatePct: 0, paidPaise: 0 });
    expect((await renderInvoicePdf(d)).length).toBeGreaterThan(1000);
  });

  it("flows onto a second page rather than overflowing", async () => {
    const d = doc();
    d.totals = computeInvoice({
      nights: 2,
      ratePerNightPaise: 500_000,
      discountPct: 0,
      extras: Array.from({ length: 60 }, (_, i) => ({ description: `Extra item ${i + 1}`, amountPaise: 10_000 })),
      gstRatePct: 12,
      paidPaise: 0,
    });
    const buf = await renderInvoicePdf(d);
    expect((await PDFDocument.load(buf)).getPageCount()).toBeGreaterThan(1);
  });
});
