import { describe, it, expect, vi } from "vitest";
import { defaultT } from "../../i18n/default-t.js";
import { emptyRow, type AddDatesForm } from "./add-dates-draft.js";
import {
  createSpecialDatesChatAdapter,
  type SpecialDatesBindings,
} from "./special-dates-chat-adapter.js";

const TODAY = "2026-12-01";
const BLANK: AddDatesForm = { rows: [emptyRow("r1", "")], shareMessage: false, sharedMessage: "" };

function setup(form: AddDatesForm = BLANK) {
  const onChange = vi.fn();
  let n = 0;
  const bindings: SpecialDatesBindings = {
    form,
    today: TODAY,
    t: defaultT,
    onChange,
    newKey: () => `new-${++n}`,
  };
  const adapter = createSpecialDatesChatAdapter(bindings);
  const validate = (data: Record<string, string>) =>
    adapter.validate({ form: "specialDates", data }, { draft: adapter.draftOf() });
  const committed = () => onChange.mock.calls[0]![0] as AddDatesForm;
  return { adapter, validate, onChange, committed };
}

describe("special dates chat adapter", () => {
  it("reads the dates and the one message as flat strings", () => {
    const { adapter } = setup({
      rows: [emptyRow("a", "2026-12-24"), emptyRow("b", "2026-12-25")],
      shareMessage: true,
      sharedMessage: "Closed for the holiday",
    });
    expect(adapter.draftOf()).toEqual({
      dates: "2026-12-24,2026-12-25",
      message: "Closed for the holiday",
    });
  });

  it("applies future dates", async () => {
    const data = { dates: "2026-12-24,2026-12-25" };
    expect(await setup().validate(data)).toEqual({ kind: "applied", data });
  });

  it.each([
    ["a date in the past", { dates: "2026-11-30" }],
    ["a repeated date", { dates: "2026-12-24,2026-12-24" }],
    ["a date that does not exist", { dates: "2026-02-31" }],
    ["an empty list", { dates: "" }],
    ["a message over the limit", { dates: "2026-12-24", message: "x".repeat(2000) }],
  ])("refuses %s", async (_name, data) => {
    expect((await setup().validate(data)).kind).toBe("rejected");
  });

  it("names the field it refused", async () => {
    const out = await setup().validate({ dates: "2026-11-30" });
    expect(out).toMatchObject({
      kind: "rejected",
      errors: { dates: expect.stringContaining("2026-11-30") },
    });
  });

  it("replaces the rows with one Closed row per date, keeping a row whose date stays", () => {
    const kept = { ...emptyRow("keep", "2026-12-24"), message: "Back on the 26th" };
    const { adapter, committed } = setup({ rows: [kept], shareMessage: false, sharedMessage: "" });
    adapter.commit({ dates: "2026-12-24,2026-12-25" });
    expect(committed().rows.map((r) => [r.key, r.date, r.kind])).toEqual([
      ["keep", "2026-12-24", "closed"],
      ["new-1", "2026-12-25", "closed"],
    ]);
    expect(committed().rows[0]!.message).toBe("Back on the 26th");
  });

  it("puts one message on a single row, and shares it across several dates", () => {
    const one = setup();
    one.adapter.commit({ dates: "2026-12-24", message: "Closed for Christmas Eve" });
    expect(one.committed().rows[0]!.message).toBe("Closed for Christmas Eve");
    expect(one.committed().shareMessage).toBe(false);

    const many = setup();
    many.adapter.commit({ dates: "2026-12-24,2026-12-25", message: "Closed for the holiday" });
    expect(many.committed()).toMatchObject({
      shareMessage: true,
      sharedMessage: "Closed for the holiday",
    });
  });

  it("refuses to drop a Special hours row by leaving its date out of the patch", async () => {
    const hours = { ...emptyRow("h", "2026-12-24"), kind: "hours" as const };
    const { validate } = setup({ rows: [hours], shareMessage: false, sharedMessage: "" });
    const out = await validate({ dates: "2026-12-26" });
    expect(out).toMatchObject({
      kind: "rejected",
      errors: { dates: expect.stringContaining("2026-12-24") },
    });
  });

  it("drops shareMessage when a patch sets the message on a sheet left with one row", () => {
    // Simulates: a sheet had 2+ rows sharing a message, a row was removed down to 1 (shareMessage
    // stays true by design), then the chat sets a new message for that single remaining row.
    const stale = {
      ...emptyRow("only", "2026-12-24"),
      message: "Closed for the holiday",
    };
    const { adapter, committed } = setup({
      rows: [stale],
      shareMessage: true,
      sharedMessage: "Closed for the holiday",
    });
    adapter.commit({ message: "Back on the 27th" });
    expect(committed().shareMessage).toBe(false);
    expect(committed().rows[0]!.message).toBe("Back on the 27th");
  });

  it("refuses a message patch that would overwrite different per-date messages", async () => {
    const { validate, onChange } = setup({
      rows: [
        { ...emptyRow("a", "2026-12-24"), message: "Closed for Christmas Eve" },
        { ...emptyRow("b", "2026-12-25"), message: "Closed for Christmas" },
      ],
      shareMessage: false,
      sharedMessage: "",
    });
    await expect(validate({ message: "Closed for the holiday" })).resolves.toEqual({
      kind: "rejected",
      errors: { message: expect.stringContaining("different message") },
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("still shares a message when the rows hold none of their own", async () => {
    const { validate } = setup({
      rows: [emptyRow("a", "2026-12-24"), emptyRow("b", "2026-12-25")],
      shareMessage: false,
      sharedMessage: "",
    });
    await expect(validate({ message: "Closed for the holiday" })).resolves.toMatchObject({
      kind: "applied",
    });
  });

  it("does not mutate the form it was given", () => {
    const before = structuredClone(BLANK);
    const { adapter } = setup(BLANK);
    adapter.commit({ dates: "2026-12-24" });
    expect(BLANK).toEqual(before);
  });
});
