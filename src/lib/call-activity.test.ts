import { describe, it, expect } from "vitest";
import { outboundFinalStatus, callMadeText, unloggedCalls } from "./call-activity";

describe("outboundFinalStatus", () => {
  it("keeps what the guest-leg webhook already decided", () => {
    expect(outboundFinalStatus("no_answer", "completed")).toBe("no_answer");
    expect(outboundFinalStatus("failed", "completed")).toBe("failed");
  });

  it("is no_answer when the staff member hangs up while the guest is still ringing", () => {
    expect(outboundFinalStatus("ringing", "completed")).toBe("no_answer");
  });

  it("is completed only when the guest had joined", () => {
    expect(outboundFinalStatus("connected", "completed")).toBe("completed");
  });

  it("follows Plivo when the staff phone itself was not answered", () => {
    expect(outboundFinalStatus("initiated", "no-answer")).toBe("no_answer");
    expect(outboundFinalStatus("initiated", "busy")).toBe("failed");
    expect(outboundFinalStatus("initiated", "completed")).toBe("failed");
  });
});

describe("callMadeText", () => {
  it("says no response when the guest did not answer", () => {
    expect(callMadeText({ status: "no_answer", repAnswered: true })).toBe("Call made — no response");
    // rows written before repAnswered was recorded
    expect(callMadeText({ status: "no_answer" })).toBe("Call made — no response");
  });

  it("does not blame the guest when the staff phone was never picked up", () => {
    expect(callMadeText({ status: "no_answer", repAnswered: false })).toBe("Call not placed — staff phone wasn't answered");
  });

  it("claims answered only when that was observed", () => {
    expect(callMadeText({ status: "completed", repAnswered: true, guestAnswered: true })).toBe("Call made — answered");
    expect(callMadeText({ status: "completed" })).toBe("Call made");
  });

  it("covers a call that did not connect, and missing metadata", () => {
    expect(callMadeText({ status: "failed" })).toBe("Call made — didn't connect");
    expect(callMadeText(null)).toBe("Call made");
  });
});

describe("unloggedCalls", () => {
  const at = (sec: number) => new Date(Date.UTC(2026, 10, 1, 10, 0, sec));
  const call = (id: string, sec: number, rep = "rep") => ({ id, guestId: "g", repKeycloakId: rep, finishedAt: at(sec) });
  const row = (sec: number, extra: { callId?: string; actorSub?: string } = {}) => ({ guestId: "g", actorSub: "rep", createdAt: at(sec), ...extra });
  const ids = (cs: { id: string }[]) => cs.map((c) => c.id);

  it("lets one old row speak for only the nearest of two back-to-back calls", () => {
    expect(ids(unloggedCalls([call("missed", 0), call("answered", 30)], [row(30)]))).toEqual(["missed"]);
  });

  it("matches on callId whatever the times say", () => {
    expect(ids(unloggedCalls([call("a", 0)], [row(59, { callId: "a" })]))).toEqual([]);
  });

  it("does not borrow another staff member's row, or a row far from the call", () => {
    expect(ids(unloggedCalls([call("a", 0)], [row(0, { actorSub: "other" })]))).toEqual(["a"]);
    expect(ids(unloggedCalls([call("a", 0)], [{ ...row(0), createdAt: new Date(at(0).getTime() + 61_000) }]))).toEqual(["a"]);
  });
});
