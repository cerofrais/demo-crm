/** With the pre-arrival rule unset, a form lead is handed out as it was when it
 *  counted as email: by the Incoming Email rule. */
import { describe, expect, it, vi } from "vitest";
import { resolveAutoAssignee } from "./enquiry-service";
import { pickAssigneeForCategory } from "./lead-assignment";

vi.mock("./prisma", () => ({ prisma: {} }));
vi.mock("./lead-assignment", async (original) => ({
  ...(await original<typeof import("./lead-assignment")>()),
  pickAssigneeForCategory: vi.fn(async () => ({ sub: "s1", name: "Email owner" })),
  pickAssigneeForCampaign: vi.fn(async () => null),
  pickAssigneeForTags: vi.fn(async () => null),
  pickAssigneeForWhatsAppNumber: vi.fn(async () => null),
}));

describe("routing a pre-arrival lead", () => {
  it("falls to the Incoming Email rule", async () => {
    expect(await resolveAutoAssignee("pre_arrival")).toEqual({ sub: "s1", name: "Email owner" });
    expect(pickAssigneeForCategory).toHaveBeenCalledWith("email");
  });

  it("is the same for a complimentary consultation lead", async () => {
    expect(await resolveAutoAssignee("complimentary")).toEqual({ sub: "s1", name: "Email owner" });
    expect(pickAssigneeForCategory).toHaveBeenLastCalledWith("email");
  });
});
