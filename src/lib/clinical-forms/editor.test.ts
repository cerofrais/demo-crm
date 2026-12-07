import { describe, it, expect } from "vitest";
import { clinicalFormDefinition, type ClinicalAnswers, type RepeatField, type RepeatItem } from "./definitions";
import { parseAnswers } from "./answers";
import {
  answersFingerprint,
  attachmentFilename,
  attachmentProblem,
  canCopyPrevious,
  entryHasContent,
  entrySummary,
  newEntry,
  pruneAnswers,
} from "./editor";

const repeat = (type: string, key: string) =>
  clinicalFormDefinition(type)!
    .sections.flatMap((s) => s.fields)
    .find((f) => f.key === key) as RepeatField;

const chart = repeat("therapy_chart", "days");

describe("pruneAnswers", () => {
  it("drops everything unanswered, and entries never used", () => {
    expect(
      pruneAnswers({
        name: "",
        diet: [],
        surgery: { answer: "", detail: "" },
        posture: { anterior: { sitting: "" } },
        days: [{ date: "", morning: [] }],
      }),
    ).toEqual({});
  });

  it("keeps what was answered", () => {
    const answers: ClinicalAnswers = {
      surgery: { answer: "no", detail: "" },
      posture: { anterior: { sitting: "upright", standing: "" } },
      days: [{ date: "2026-03-04", cleansing: [] }, {} as RepeatItem],
    };
    expect(pruneAnswers(answers)).toEqual({
      surgery: { answer: "no", detail: "" },
      posture: { anterior: { sitting: "upright" } },
      days: [{ date: "2026-03-04" }],
    });
  });

  it("does not count a box typed into and cleared as a change", () => {
    expect(answersFingerprint({ name: "A", notes: "" })).toBe(answersFingerprint({ name: "A" }));
  });
});

describe("newEntry", () => {
  it("dates a new entry today", () => {
    expect(newEntry(chart, "2026-03-05")).toEqual({ date: "2026-03-05" });
  });

  it("copies only the ticks from the previous day, and not by reference", () => {
    const previous = { date: "2026-03-04", specialInstructions: "fasting", morning: ["DD", "TSM"] };
    const next = newEntry(chart, "2026-03-05", previous);
    expect(next).toEqual({ date: "2026-03-05", morning: ["DD", "TSM"] });
    expect(next.morning).not.toBe(previous.morning);
    expect(parseAnswers(clinicalFormDefinition("therapy_chart")!, { days: [next] }).ok).toBe(true);
  });

  it("offers copying only where entries are ticks", () => {
    expect(canCopyPrevious(chart)).toBe(true);
    expect(canCopyPrevious(repeat("daily_follow_up", "entries"))).toBe(false);
  });
});

describe("collapsed entries", () => {
  it("summarises the day and what is in it", () => {
    expect(entrySummary(chart, { date: "2026-03-04", morning: ["DD", "TSM"] })).toEqual({
      when: "4 Mar 2026",
      what: "2 ticked",
    });
  });

  it("knows an entry holding only its date is safe to remove", () => {
    expect(entryHasContent(chart, { date: "2026-03-04", morning: [] })).toBe(false);
    expect(entryHasContent(chart, { date: "2026-03-04", morning: ["DD"] })).toBe(true);
  });
});

describe("attachments", () => {
  it("accepts scans and refuses what the medical category will not take", () => {
    expect(attachmentProblem({ name: "a.pdf", type: "application/pdf", size: 10 })).toBeNull();
    expect(attachmentProblem({ name: "a.JPG", type: "", size: 10 })).toBeNull();
    expect(attachmentProblem({ name: "a.heic", type: "image/heic", size: 10 })).toMatch(/only PDF/);
    expect(attachmentProblem({ name: "a.svg", type: "image/svg+xml", size: 10 })).toMatch(/only PDF/);
    expect(attachmentProblem({ name: "a.pdf", type: "application/pdf", size: 26 * 1024 * 1024 })).toMatch(/25 MB/);
  });

  it("names a file after its form, so two scan.pdf files do not clash", () => {
    const form = { id: "abcdef12-0000", title: "Therapy Chart", formDate: "2026-03-04" };
    expect(attachmentFilename(form, "scan.pdf")).toBe("Therapy Chart 2026-03-04 abcdef12 - scan.pdf");
    expect(attachmentFilename(form, "scan.pdf", 2)).toBe("Therapy Chart 2026-03-04 abcdef12 - scan (2).pdf");
  });
});
