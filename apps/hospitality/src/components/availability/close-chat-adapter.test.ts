import { describe, it, expect, vi } from "vitest";
import { defaultT } from "../../i18n/default-t.js";
import type { CloseForm } from "./close-draft.js";
import { createCloseChatAdapter, type CloseBindings } from "./close-chat-adapter.js";

const TODAY = "2026-12-01";
const FORM: CloseForm = {
  what: { kind: "venue" },
  when: { kind: "date", date: "" },
  fromMinute: null,
  staffNote: "",
  guestMessage: "",
};
const SERVICES = [
  { id: "svc-lunch", name: "Lunch" },
  { id: "svc-dinner", name: "Dinner" },
];

function setup(form: CloseForm = FORM, busy = false) {
  const onChange = vi.fn();
  const bindings: CloseBindings = {
    form,
    today: TODAY,
    t: defaultT,
    services: SERVICES,
    busy,
    onChange,
  };
  const adapter = createCloseChatAdapter(bindings);
  const validate = (data: Record<string, string>) =>
    adapter.validate({ form: "closeVenue", data }, { draft: adapter.draftOf() });
  const committed = () => onChange.mock.calls[0]![0] as CloseForm;
  return { adapter, validate, onChange, committed };
}

describe("close dialog chat adapter", () => {
  it("reads the form as flat strings", () => {
    const { adapter } = setup({
      ...FORM,
      what: { kind: "service", serviceId: "svc-dinner" },
      when: { kind: "range", from: "2026-12-24", to: "2026-12-26" },
      guestMessage: "Closed for the holiday",
    });
    expect(adapter.draftOf()).toMatchObject({
      what: "service",
      service: "Dinner",
      when: "range",
      from: "2026-12-24",
      to: "2026-12-26",
      guestMessage: "Closed for the holiday",
    });
  });

  it("sets what and when, mapping a service by name", () => {
    const { adapter, committed } = setup();
    adapter.commit({ what: "service", service: " dinner ", when: "date", date: "2026-12-24" });
    expect(committed()).toMatchObject({
      what: { kind: "service", serviceId: "svc-dinner" },
      when: { kind: "date", date: "2026-12-24" },
    });
  });

  it("maps a service whose name differs only by accents (#14766)", () => {
    const { adapter, committed } = setup();
    adapter.commit({ what: "service", service: "Dínner" });
    expect(committed().what).toEqual({ kind: "service", serviceId: "svc-dinner" });
  });

  it("pauses booking channels, and tonight needs no date", () => {
    const { adapter, committed } = setup();
    adapter.commit({ what: "booking", channels: "online,phone", when: "tonight" });
    expect(committed()).toMatchObject({
      what: { kind: "booking", types: ["online", "phone"] },
      when: { kind: "tonight" },
    });
  });

  it("reads a lone date as a one-date closure and a from/to pair as a range", () => {
    const one = setup();
    one.adapter.commit({ date: "2026-12-24" });
    expect(one.committed().when).toEqual({ kind: "date", date: "2026-12-24" });
    const range = setup();
    range.adapter.commit({ when: "range", from: "2026-12-24", to: "2026-12-26" });
    expect(range.committed().when).toEqual({ kind: "range", from: "2026-12-24", to: "2026-12-26" });
  });

  it("keeps what it was not told about, and does not mutate the form", () => {
    const form: CloseForm = { ...FORM, staffNote: "Pipe burst", guestMessage: "" };
    const { adapter, committed } = setup(form);
    adapter.commit({ guestMessage: "We are closed tonight" });
    expect(committed()).toMatchObject({
      staffNote: "Pipe burst",
      guestMessage: "We are closed tonight",
    });
    expect(form.guestMessage).toBe("");
  });

  it("does not advance the dialog: commit only changes the form", () => {
    const { adapter, onChange } = setup();
    adapter.commit({ when: "tonight" });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an unknown service", { what: "service", service: "Brunch" }],
    ["a service with no name", { what: "service" }],
    ["a channel that is not offered", { what: "booking", channels: "fax" }],
    ["a date in the past", { when: "date", date: "2026-11-30" }],
    ["a range that ends before it starts", { when: "range", from: "2026-12-26", to: "2026-12-24" }],
    ["a date that does not exist", { when: "date", date: "2026-02-31" }],
    ["a guest message over the limit", { guestMessage: "x".repeat(300) }],
    ["a kind of closure the chat does not set", { what: "section" }],
  ])("refuses %s", async (_name, data) => {
    expect((await setup().validate(data)).kind).toBe("rejected");
  });

  it("refuses any patch while a save is in flight", async () => {
    const out = await setup(FORM, true).validate({ when: "tonight" });
    expect(out.kind).toBe("rejected");
  });

  it("applies a complete request", async () => {
    const data = { what: "venue", when: "range", from: "2026-12-24", to: "2026-12-26" };
    expect(await setup().validate(data)).toEqual({ kind: "applied", data });
  });

  it.each([
    ["a date with no date given", { when: "date" }],
    ["a range with no from or to", { when: "range" }],
  ])("refuses %s as incomplete, rather than applying it silently", async (_name, data) => {
    const out = await setup().validate(data);
    expect(out.kind).toBe("rejected");
    expect(out).toMatchObject({ errors: { when: expect.any(String) } });
  });
});
