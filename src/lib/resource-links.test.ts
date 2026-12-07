import { describe, expect, it } from "vitest";
import {
  formatLinkForHtml,
  formatLinkForText,
  groupLinksByFolder,
  matchesLinkQuery,
  normalizeLinkFolderName,
  normalizeLinkUrl,
  type ResourceLinkDTO,
} from "./resource-links";

/**
 * A stored link is rendered into an outgoing email as an anchor and pasted
 * into WhatsApp messages, so what this accepts is what a guest's mail client
 * will execute. These cases are the boundary, not a formatting preference.
 */
describe("normalizeLinkUrl", () => {
  it("accepts ordinary http and https addresses", () => {
    expect(normalizeLinkUrl("https://trewellness.in/offers/")).toBe("https://trewellness.in/offers/");
    expect(normalizeLinkUrl("http://trewellness.in/x")).toBe("http://trewellness.in/x");
  });

  it("assumes https for an address typed without one", () => {
    // How people actually type a URL. Refusing it teaches them to paste
    // something they have not read instead.
    expect(normalizeLinkUrl("trewellness.in/offers")).toBe("https://trewellness.in/offers");
  });

  it("keeps the query string and fragment intact", () => {
    expect(normalizeLinkUrl("https://a.com/b?c=1&d=2#e")).toBe("https://a.com/b?c=1&d=2#e");
  });

  it("refuses every scheme that is not http or https", () => {
    for (const bad of [
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      "data:text/html;base64,PHNjcmlwdD4=",
      "file:///etc/passwd",
      "vbscript:msgbox(1)",
    ]) {
      expect(normalizeLinkUrl(bad), bad).toBeNull();
    }
  });

  it("refuses a scheme smuggled past a regex with whitespace", () => {
    // "java\nscript:" is the classic way around a naive /^javascript:/ check.
    expect(normalizeLinkUrl("java\nscript:alert(1)")).toBeNull();
    expect(normalizeLinkUrl("https://a.com/ b")).toBeNull();
  });

  it("refuses something that is not an address at all", () => {
    expect(normalizeLinkUrl("")).toBeNull();
    expect(normalizeLinkUrl("   ")).toBeNull();
    expect(normalizeLinkUrl("just some words")).toBeNull();
    // Parses, but points at no host.
    expect(normalizeLinkUrl("https:///nowhere")).toBeNull();
    // No dot: a bare word becomes "https://word", which resolves to nothing
    // useful and is almost always a typo.
    expect(normalizeLinkUrl("localhostish")).toBeNull();
  });

  it("refuses an absurdly long one rather than storing it", () => {
    expect(normalizeLinkUrl("https://a.com/" + "x".repeat(2100))).toBeNull();
  });
});

describe("formatLinkForText", () => {
  it("puts the bare URL last, on its own", () => {
    // WhatsApp only linkifies and previews a bare URL — markdown, or a URL
    // followed by punctuation, arrives as plain text.
    expect(formatLinkForText({ name: "Brochure", url: "https://a.com/b" })).toBe("Brochure\nhttps://a.com/b");
  });
});

describe("formatLinkForHtml", () => {
  it("makes a real anchor", () => {
    const html = formatLinkForHtml({ name: "Brochure", url: "https://a.com/b" });
    expect(html).toBe('<a href="https://a.com/b" target="_blank" rel="noopener noreferrer">Brochure</a>');
  });

  it("escapes a name that contains markup", () => {
    expect(formatLinkForHtml({ name: '<img src=x onerror=alert(1)>', url: "https://a.com" })).toContain(
      "&lt;img src=x onerror=alert(1)&gt;",
    );
  });

  it("renders a bad stored URL inert instead of as a live anchor", () => {
    // Belt and braces: the write path refuses these, but this is the
    // function whose output lands in an email, and a row written before that
    // check existed — or by hand in psql — must not be what gets through.
    const html = formatLinkForHtml({ name: "Bad", url: "javascript:alert(1)" });
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("href");
  });
});

describe("normalizeLinkFolderName", () => {
  it("collapses whitespace and caps the length", () => {
    expect(normalizeLinkFolderName("  Brochures   and   forms ")).toBe("Brochures and forms");
    expect(normalizeLinkFolderName("x".repeat(80))!.length).toBe(60);
  });

  it("treats blank as no folder", () => {
    expect(normalizeLinkFolderName("   ")).toBeNull();
    expect(normalizeLinkFolderName(null)).toBeNull();
  });
});

const link = (over: Partial<ResourceLinkDTO>): ResourceLinkDTO => ({
  id: "1", name: "n", url: "https://a.com", description: null,
  folderId: null, folderName: null, archivedAt: null, createdAt: "", ...over,
});

describe("groupLinksByFolder", () => {
  it("sorts folders A-Z, then Others, then unfiled", () => {
    const groups = groupLinksByFolder([
      link({ id: "1", folderName: null }),
      link({ id: "2", folderName: "Others" }),
      link({ id: "3", folderName: "Zebra" }),
      link({ id: "4", folderName: "Brochures" }),
    ]);
    expect(groups.map((g) => g.folder)).toEqual(["Brochures", "Zebra", "Others", null]);
  });

  it("keeps links of the same folder together", () => {
    const groups = groupLinksByFolder([
      link({ id: "1", folderName: "A" }),
      link({ id: "2", folderName: "B" }),
      link({ id: "3", folderName: "A" }),
    ]);
    expect(groups.find((g) => g.folder === "A")!.links.map((l) => l.id)).toEqual(["1", "3"]);
  });
});

describe("matchesLinkQuery", () => {
  const l = link({ name: "Detox brochure", description: "PDF for the 7-day", url: "https://a.com/detox", folderName: "Brochures" });

  it("searches the name, description, url and folder", () => {
    for (const q of ["detox", "7-day", "a.com", "brochures", "DETOX"]) {
      expect(matchesLinkQuery(l, q), q).toBe(true);
    }
  });

  it("matches everything on an empty query", () => {
    expect(matchesLinkQuery(l, "  ")).toBe(true);
  });

  it("misses what is not there", () => {
    expect(matchesLinkQuery(l, "massage")).toBe(false);
  });
});
