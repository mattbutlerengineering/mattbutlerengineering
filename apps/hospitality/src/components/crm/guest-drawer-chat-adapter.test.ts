import { describe, it, expect, vi } from "vitest";
import { defaultT } from "../../i18n/default-t.js";
import {
  createGuestDrawerChatAdapter,
  type GuestDrawerBindings,
} from "./guest-drawer-chat-adapter.js";

const DRAFT = {
  name: "Ana Garcia",
  email: "",
  phone: "",
  notes: "",
  tags: "regular",
  dietaryRestrictions: "nut-free",
};

function setup(draft: Record<string, string> = DRAFT) {
  const bindings: GuestDrawerBindings = {
    draft,
    t: defaultT,
    setField: vi.fn(),
    setExtras: vi.fn(),
  };
  return { adapter: createGuestDrawerChatAdapter(bindings), bindings };
}

const patch = (data: Record<string, string>) => ({ form: "guest" as const, data });

describe("createGuestDrawerChatAdapter", () => {
  it("reads its draft as flat strings", () => {
    const { adapter } = setup();
    expect(adapter.form).toBe("guest");
    expect(adapter.draftOf()).toEqual(DRAFT);
  });

  it("applies a phone and a dietary value", async () => {
    const { adapter } = setup();
    const data = { phone: "555 0142", dietaryRestrictions: "vegetarian" };
    expect(await adapter.validate(patch(data), { draft: DRAFT })).toEqual({
      kind: "applied",
      data,
    });
  });

  it("rejects an invalid email with the drawer's message and applies nothing", async () => {
    const { adapter } = setup();
    const out = await adapter.validate(patch({ email: "not-an-email", phone: "555 0142" }), {
      draft: DRAFT,
    });
    expect(out).toEqual({
      kind: "rejected",
      errors: { email: defaultT("crm.drawer.invalidEmail") },
    });
  });

  it("rejects an invalid phone and an empty name", async () => {
    const { adapter } = setup();
    expect(await adapter.validate(patch({ phone: "abc" }), { draft: DRAFT })).toMatchObject({
      kind: "rejected",
      errors: { phone: defaultT("crm.drawer.invalidPhone") },
    });
    expect(await adapter.validate(patch({ name: "" }), { draft: DRAFT })).toMatchObject({
      kind: "rejected",
      errors: { name: defaultT("crm.drawer.nameRequired") },
    });
  });

  it("does not block a patch because another field in the form is already invalid", async () => {
    const { adapter } = setup();
    const handEdited = { ...DRAFT, email: "half-typed@" };
    const out = await adapter.validate(patch({ phone: "555 0142" }), { draft: handEdited });
    expect(out.kind).toBe("applied");
  });

  it("rejects a dietary value outside the eight options, naming it", async () => {
    const { adapter } = setup();
    const out = await adapter.validate(patch({ dietaryRestrictions: "vegetarian, pescatarian" }), {
      draft: DRAFT,
    });
    expect(out).toMatchObject({
      kind: "rejected",
      errors: { dietaryRestrictions: expect.stringContaining("pescatarian") },
    });
  });

  it("rejects an empty dietary list and an over-long tag", async () => {
    const { adapter } = setup();
    const bad: Record<string, string>[] = [
      { dietaryRestrictions: " , " },
      { tags: "x".repeat(41) },
    ];
    for (const data of bad) {
      expect((await adapter.validate(patch(data), { draft: DRAFT })).kind).toBe("rejected");
    }
  });

  it("rejects an empty value that would clear an email, phone or notes the guest already has", async () => {
    const held = { ...DRAFT, email: "ana@example.com", phone: "555 0142", notes: "Severe allergy" };
    const { adapter } = setup(held);
    for (const field of ["email", "phone", "notes"] as const) {
      const out = await adapter.validate(patch({ [field]: "" }), { draft: held });
      expect(out.kind).toBe("rejected");
      if (out.kind === "rejected") expect(Object.keys(out.errors)).toEqual([field]);
    }
  });

  it("still accepts an empty value for a field the guest does not have yet", async () => {
    const { adapter } = setup();
    const out = await adapter.validate(patch({ phone: "" }), { draft: DRAFT });
    expect(out.kind).toBe("applied");
  });

  it("adds a note after the one the guest already has, never replacing it", () => {
    const held = { ...DRAFT, notes: "Severe peanut allergy" };
    const { adapter, bindings } = setup(held);
    adapter.commit({ notes: "Likes the window" });
    expect(bindings.setField).toHaveBeenCalledWith(
      "notes",
      "Severe peanut allergy\nLikes the window"
    );
  });

  it("does not repeat a note the guest already has", () => {
    const held = { ...DRAFT, notes: "Severe peanut allergy\nLikes the window" };
    const { adapter, bindings } = setup(held);
    adapter.commit({ notes: "Likes the window" });
    expect(bindings.setField).toHaveBeenCalledWith("notes", held.notes);
  });

  it("keeps the held note word for word when the new text merely contains it", () => {
    const held = { ...DRAFT, notes: "Nut allergy" };
    const { adapter, bindings } = setup(held);
    adapter.commit({ notes: "No nut allergy reported" });
    expect(bindings.setField).toHaveBeenCalledWith("notes", "Nut allergy\nNo nut allergy reported");
  });

  it("adds a note that only appears inside a held note, so a correction is never dropped", () => {
    const cases: Array<[string, string]> = [
      ["Not allergic to nuts", "allergic to nuts"],
      ["peanut allergy", "nut"],
      ["no nuts", "no"],
    ];
    for (const [heldNote, added] of cases) {
      const { adapter, bindings } = setup({ ...DRAFT, notes: heldNote });
      adapter.commit({ notes: added });
      expect(bindings.setField).toHaveBeenCalledWith("notes", `${heldNote}\n${added}`);
    }
  });

  it("keeps the held note first when the new text extends it", () => {
    const held = { ...DRAFT, notes: "likes the window" };
    const { adapter, bindings } = setup(held);
    adapter.commit({ notes: "Likes the window, and the patio" });
    expect(bindings.setField).toHaveBeenCalledWith(
      "notes",
      "likes the window\nLikes the window, and the patio"
    );
  });

  it("does not repeat a held note that differs only in spacing or line breaks", () => {
    const held = { ...DRAFT, notes: "Severe peanut allergy" };
    for (const added of [
      "severe  peanut allergy",
      "Severe peanut\nallergy",
      "  severe peanut allergy ",
    ]) {
      const { adapter, bindings } = setup(held);
      adapter.commit({ notes: added });
      expect(bindings.setField).toHaveBeenCalledWith("notes", "Severe peanut allergy");
    }
  });

  it("does not repeat a held note that differs only in case", () => {
    const held = { ...DRAFT, notes: "Severe peanut allergy\nLikes the window" };
    const { adapter, bindings } = setup(held);
    adapter.commit({ notes: "likes the WINDOW" });
    expect(bindings.setField).toHaveBeenCalledWith("notes", held.notes);
  });

  it("leaves notes unchanged at commit when a hand edit made the note overflow", () => {
    const { adapter, bindings } = setup({ ...DRAFT, notes: "a".repeat(480) });
    adapter.commit({ notes: "b".repeat(50) });
    expect(bindings.setField).not.toHaveBeenCalledWith("notes", expect.anything());
  });

  it("does not reject a line the guest already has in a held note that is over the limit", async () => {
    const held = { ...DRAFT, notes: `Likes the window\n${"a".repeat(500)}` };
    const { adapter } = setup(held);
    const out = await adapter.validate(patch({ notes: "likes the window" }), { draft: held });
    expect(out.kind).toBe("applied");
  });

  it("rejects new text that only appears inside a held note that is over the limit", async () => {
    const held = { ...DRAFT, notes: `Likes the window ${"a".repeat(500)}` };
    const { adapter } = setup(held);
    const out = await adapter.validate(patch({ notes: "likes the window" }), { draft: held });
    expect(out.kind).toBe("rejected");
  });

  it("counts the held note toward the length limit when a note is added", async () => {
    const held = { ...DRAFT, notes: "a".repeat(480) };
    const { adapter } = setup(held);
    const out = await adapter.validate(patch({ notes: "b".repeat(50) }), { draft: held });
    expect(out.kind).toBe("rejected");
    if (out.kind === "rejected") expect(Object.keys(out.errors)).toEqual(["notes"]);
  });

  it("commits scalar fields through setField and adds list values to what the form holds", () => {
    const { adapter, bindings } = setup();
    adapter.commit({
      phone: "555 0142",
      notes: "Prefers the patio",
      dietaryRestrictions: "Vegetarian, nut-free",
      tags: "birthday club",
    });
    expect(bindings.setField).toHaveBeenCalledWith("phone", "555 0142");
    expect(bindings.setField).toHaveBeenCalledWith("notes", "Prefers the patio");
    expect(bindings.setExtras).toHaveBeenCalledWith({
      dietaryRestrictions: ["nut-free", "vegetarian"],
      tags: ["regular", "birthday club"],
    });
  });
});
