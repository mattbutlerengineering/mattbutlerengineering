import { describe, it, expect, vi } from "vitest";
import { applyFormPatch } from "./apply-form-patch.js";
import type { FormChatAdapter } from "./form-chat-adapter.js";
import type { FormPatchOutcome } from "./form-chat-stream.js";

function adapter(
  validate: FormChatAdapter["validate"] = async (patch) => ({
    kind: "applied",
    data: patch.data,
  })
) {
  const double: FormChatAdapter = {
    form: "newReservation",
    draftOf: () => ({ partySize: "2" }),
    validate: vi.fn(validate),
    commit: vi.fn(),
  };
  return double;
}

const DRAFT = { partySize: "2" };

describe("applyFormPatch", () => {
  it.each([
    ["an unknown form id", { form: "menu", data: { partySize: "6" } }],
    ["another form than the adapter's", { form: "walkIn", data: { partySize: "6" } }],
    ["an unknown field", { form: "newReservation", data: { startTimeX: "19:00" } }],
    ["a field of another form", { form: "newReservation", data: { notes: "hi" } }],
    ["a non-string value", { form: "newReservation", data: { partySize: 6 } }],
    ["data that is not an object", { form: "newReservation", data: "partySize=6" }],
    ["a patch that is not an object", "nope"],
    ["null", null],
  ])("returns malformed and calls nothing for %s", async (_name, patch) => {
    const a = adapter();
    const out = await applyFormPatch(a, DRAFT, patch);
    expect(out).toEqual({ kind: "malformed" });
    expect(a.validate).not.toHaveBeenCalled();
    expect(a.commit).not.toHaveBeenCalled();
  });

  it("returns rejected with the errors by field, and never commits", async () => {
    const a = adapter(async () => ({ kind: "rejected", errors: { startTime: "No open slot" } }));
    const out = await applyFormPatch(a, DRAFT, {
      form: "newReservation",
      data: { startTime: "03:00" },
    });
    expect(out).toEqual({ kind: "rejected", errors: { startTime: "No open slot" } });
    expect(a.commit).not.toHaveBeenCalled();
  });

  it("treats a validate that throws as rejected with the could-not-check line, applying nothing", async () => {
    const a = adapter(async () => {
      throw new Error("lookup down");
    });
    const out = await applyFormPatch(a, DRAFT, {
      form: "newReservation",
      data: { partySize: "6" },
    });
    expect(out.kind).toBe("rejected");
    const messages = Object.values((out as Extract<FormPatchOutcome, { kind: "rejected" }>).errors);
    expect(messages.join(" ")).toMatch(/could not check that/i);
    expect(a.commit).not.toHaveBeenCalled();
  });

  it("returns applied with the adapter's accepted data, handing validate the draft it lands on", async () => {
    const a = adapter();
    const out = await applyFormPatch(a, DRAFT, {
      form: "newReservation",
      data: { partySize: "6", startTime: "19:00" },
    });
    expect(out).toEqual({ kind: "applied", data: { partySize: "6", startTime: "19:00" } });
    expect(a.validate).toHaveBeenCalledWith(
      { form: "newReservation", data: { partySize: "6", startTime: "19:00" } },
      { draft: DRAFT }
    );
  });
});
