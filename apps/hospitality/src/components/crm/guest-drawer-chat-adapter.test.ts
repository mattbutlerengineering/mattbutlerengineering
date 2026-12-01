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
