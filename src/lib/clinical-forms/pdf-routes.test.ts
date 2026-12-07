/** The two PDF routes: who gets a PDF, what is recorded, and what must fail. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { PDFDocument } from "pdf-lib";
import { GET as filled } from "@/app/api/clinical-forms/[id]/pdf/route";
import { GET as blank } from "@/app/api/clinical-forms/blank/[type]/pdf/route";
import { auth } from "@/lib/auth";
import { encryptJson } from "@/lib/crypto";
import { prisma } from "@/lib/prisma";
import { clinicalPdfFilename, contentDisposition } from "./pdf-response";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/session-revocation", () => ({ isSessionRevoked: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({ prisma: { clinicalForm: { findUnique: vi.fn() }, activity: { create: vi.fn() } } }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

// A throwaway key for this test only.
process.env.HEALTH_ENCRYPTION_KEY = "ab".repeat(32);

const signedInAs = (...roles: string[]) =>
  vi.mocked(auth).mockResolvedValue({ user: { sub: "user-1", name: "Dr. Test" }, roles } as never);

const SECRET = "sample-complaint-text";

function stored(overrides: Record<string, unknown> = {}) {
  const blob = encryptJson({ chiefComplaint: SECRET, consentDate: "2026-12-01" });
  return {
    id: "form-1",
    guestId: "guest-1",
    formType: "therapy_consent",
    formDate: new Date("2026-12-01T00:00:00Z"),
    source: "software",
    encryptedData: blob.ciphertext,
    iv: blob.iv,
    authTag: blob.authTag,
    guest: { fullName: "Zoë Sample", uhid: "TREH-20261201000001", deletedAt: null },
    ...overrides,
  };
}

const found = (row: unknown) => vi.mocked(prisma.clinicalForm.findUnique).mockResolvedValue(row as never);
const get = (query = "") => filled(new NextRequest(`http://test.local/api/clinical-forms/form-1/pdf${query}`), { params: { id: "form-1" } });
const getBlank = (type: string, query = "") =>
  blank(new NextRequest(`http://test.local/api/clinical-forms/blank/${type}/pdf${query}`), { params: { type } });
const errorOf = async (res: Response) => ((await res.json()) as { error: { code: string; message: string } }).error;

beforeEach(() => {
  vi.clearAllMocks();
  signedInAs("DOCTOR");
});

describe("GET /api/clinical-forms/[id]/pdf", () => {
  it("shows the filled form inline, uncached, and records who took it without its contents", async () => {
    found(stored());
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("content-disposition")).toMatch(/^inline; filename="TREH-20261201000001 - /);
    expect((await PDFDocument.load(await res.arrayBuffer())).getPageCount()).toBe(1);
    expect(prisma.activity.create).toHaveBeenCalledWith({
      data: {
        guestId: "guest-1",
        actorSub: "user-1",
        actorRole: "DOCTOR",
        actorName: "Dr. Test",
        actionType: "clinical_form_download",
        metadata: { clinicalFormId: "form-1", formType: "therapy_consent" },
      },
    });
  });

  it("downloads under a readable name, using the guest's name when there is no UHID", async () => {
    found(stored({ guest: { fullName: "Zoë Sample", uhid: null, deletedAt: null } }));
    const disposition = (await get("?download=1")).headers.get("content-disposition")!;
    expect(disposition).toMatch(/^attachment; filename="Zoe Sample - Personalized Therapy Consent Form - 2026-12-01\.pdf"/);
    expect(disposition).toContain("filename*=UTF-8''Zo%C3%AB%20Sample");
  });

  it("answers 404 for a scanned paper form and points at its attachments", async () => {
    found(stored({ source: "scan" }));
    const res = await get();
    expect(res.status).toBe(404);
    expect((await errorOf(res)).message).toContain("attachments");
    expect(prisma.activity.create).not.toHaveBeenCalled();
  });

  it("is an error, never a blank form, when the record cannot be decrypted", async () => {
    found(stored({ authTag: Buffer.alloc(16) }));
    const res = await get();
    expect(res.status).toBe(500);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect((await errorOf(res)).code).toBe("DECRYPT_FAILED");
    expect(prisma.activity.create).not.toHaveBeenCalled();
  });

  it("answers 404 for a form that does not exist or belongs to an erased guest", async () => {
    found(null);
    expect((await get()).status).toBe(404);
    found(stored({ guest: { fullName: "x", uhid: null, deletedAt: new Date() } }));
    expect((await get()).status).toBe(404);
  });

  it("needs clinical.view", async () => {
    signedInAs("SALES");
    expect((await get()).status).toBe(403);
    expect((await getBlank("therapy_consent")).status).toBe(403);
    vi.mocked(auth).mockResolvedValue(null as never);
    expect((await get()).status).toBe(401);
    expect(prisma.clinicalForm.findUnique).not.toHaveBeenCalled();
  });
});

describe("GET /api/clinical-forms/blank/[type]/pdf", () => {
  it("prints an empty form without recording anything", async () => {
    const res = await getBlank("physio_assessment", "?download=1");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("content-disposition")).toContain('attachment; filename="Physiotherapy and Postural Assessment - blank.pdf"');
    expect((await PDFDocument.load(await res.arrayBuffer())).getPageCount()).toBe(4);
    expect(prisma.activity.create).not.toHaveBeenCalled();
  });

  it("answers 404 for a type that does not exist", async () => {
    expect((await getBlank("nope")).status).toBe(404);
  });
});

describe("PDF file names", () => {
  it("drops characters a filesystem or a header cannot take", () => {
    const name = clinicalPdfFilename(['A/B\\C: "D"\r\n', "Therapy Chart", null]);
    expect(name).toBe("A B C D - Therapy Chart.pdf");
    expect(contentDisposition("inline", "శ్రీ.pdf")).toMatch(/^inline; filename="_+\.pdf"; filename\*=UTF-8''%E0/);
  });
});
