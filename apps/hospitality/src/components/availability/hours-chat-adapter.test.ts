import { describe, it, expect, vi } from "vitest";
import { defaultT } from "../../i18n/default-t.js";
import { createHoursChatAdapter, type HoursBindings } from "./hours-chat-adapter.js";
import { emptyService, type QuickSetupDraft } from "./quick-setup-draft.js";
import { weekdayLabel } from "./hours-chat-patch.js";

const DRAFT: QuickSetupDraft = {
  services: [
    {
      ...emptyService("s1"),
      name: "Dinner",
      opens: "17:00",
      lastSeating: "21:30",
      closes: "22:00",
    },
  ],
  days: [2, 3, 4, 5, 6],
};

function setup(over: Partial<HoursBindings> = {}) {
  const onChange = vi.fn();
  const schedule = { name: "Summer", startsOn: null, endsOn: null, datesEditable: true };
  const setName = vi.fn();
  const setStartsOn = vi.fn();
  const setEndsOn = vi.fn();
  const bindings: HoursBindings = {
    form: "seasonalHours",
    draft: DRAFT,
    onChange,
    t: defaultT,
    weekdayName: (d) => weekdayLabel(d, "en-US"),
    newId: () => "new-1",
    schedule: { ...schedule, setName, setStartsOn, setEndsOn },
    ...over,
  };
  const adapter = createHoursChatAdapter(bindings);
  const validate = (data: Record<string, string>) =>
    adapter.validate({ form: bindings.form, data }, { draft: adapter.draftOf() });
  return { adapter, validate, onChange, setName, setStartsOn, setEndsOn };
}

describe("hours chat adapter", () => {
  it("reads the services as one summary, and the schedule's own fields when seasonal", () => {
    expect(setup().adapter.draftOf()).toEqual({
      services: expect.stringContaining("Dinner 17:00-22:00"),
      name: "Summer",
      startsOn: "",
      endsOn: "",
    });
  });

  it("reads only the summary on the regular hours form", () => {
    const { adapter } = setup({ form: "regularHours", schedule: undefined });
    expect(Object.keys(adapter.draftOf())).toEqual(["services"]);
  });

  it("applies hours and schedule fields together", async () => {
    const data = {
      closes: "23:00",
      startsOn: "2027-06-01",
      endsOn: "2027-08-31",
      name: "Summer 27",
    };
    expect(await setup().validate(data)).toEqual({ kind: "applied", data });
  });

  it("builds a second patch in the same reply on the first, before the form re-renders", () => {
    const { adapter, onChange } = setup();
    adapter.commit({ closes: "23:00" });
    adapter.commit({ opens: "16:00" });
    const last = onChange.mock.calls.at(-1)?.[0] as QuickSetupDraft;
    expect(last.services[0]).toMatchObject({ opens: "16:00", closes: "23:00" });
  });

  it("refuses an end before the start with the editor's own sentence", async () => {
    const out = await setup().validate({ startsOn: "2027-08-31", endsOn: "2027-06-01" });
    expect(out).toMatchObject({ kind: "rejected" });
    expect(JSON.stringify(out)).toMatch(/end/i);
  });

  it("refuses a date that does not exist", async () => {
    expect((await setup().validate({ startsOn: "2027-02-31" })).kind).toBe("rejected");
  });

  it("refuses dates on an existing schedule, whose dates the editor does not offer", async () => {
    const { validate } = setup({
      schedule: {
        name: "Summer",
        startsOn: null,
        endsOn: null,
        datesEditable: false,
        setName: vi.fn(),
        setStartsOn: vi.fn(),
        setEndsOn: vi.fn(),
      },
    });
    expect((await validate({ endsOn: "2027-08-31" })).kind).toBe("rejected");
  });

  it("refuses days on an existing schedule, whose days the editor fixes", async () => {
    const { validate } = setup({
      schedule: {
        name: "Summer",
        startsOn: null,
        endsOn: null,
        datesEditable: false,
        setName: vi.fn(),
        setStartsOn: vi.fn(),
        setEndsOn: vi.fn(),
      },
    });
    const out = await validate({ days: "mon" });
    expect(out).toMatchObject({ kind: "rejected", errors: { days: expect.any(String) } });
  });

  it("still takes days on the regular hours form", async () => {
    const { validate } = setup({ form: "regularHours", schedule: undefined });
    expect((await validate({ days: "tue,wed" })).kind).toBe("applied");
  });

  it("refuses hours the form would flag", async () => {
    expect((await setup().validate({ opens: "23:00", closes: "22:00" })).kind).toBe("rejected");
  });

  it("commits the new week through the form's own change handler, and schedule fields through their setters", () => {
    const { adapter, onChange, setName, setStartsOn, setEndsOn } = setup();
    adapter.commit({
      closes: "23:00",
      name: "Summer 27",
      startsOn: "2027-06-01",
      endsOn: "2027-08-31",
    });
    const next = onChange.mock.calls[0]![0] as QuickSetupDraft;
    expect(next.services[0]!.closes).toBe("23:00");
    expect(DRAFT.services[0]!.closes).toBe("22:00");
    expect(setName).toHaveBeenCalledWith("Summer 27");
    expect(setStartsOn).toHaveBeenCalledWith("2027-06-01");
    expect(setEndsOn).toHaveBeenCalledWith("2027-08-31");
  });

  // A new schedule shows no days until Starting is set, its services' own included. A days patch
  // lands on the draft as Starting would show it, so a service it does not name keeps its days.
  it.each([
    ["with the start", { startsOn: "2027-06-01" }, [0, 1, 2, 3, 4, 5, 6]],
    ["before the start", {}, []],
  ])("keeps another service's own days on a days patch %s", (_when, start, shared) => {
    const brunch = {
      ...DRAFT.services[0]!,
      id: "s0",
      name: "Brunch",
      opens: "10:00",
      lastSeating: "13:30",
      closes: "14:00",
    };
    const onChange = vi.fn();
    const { adapter } = setup({
      draft: { services: [brunch, DRAFT.services[0]!], days: [] },
      onChange,
      schedule: {
        name: "",
        startsOn: null,
        endsOn: null,
        datesEditable: true,
        draftOnceStarted: {
          services: [{ ...brunch, days: [6, 0] }, DRAFT.services[0]!],
          days: [0, 1, 2, 3, 4, 5, 6],
        },
        setName: vi.fn(),
        setStartsOn: vi.fn(),
        setEndsOn: vi.fn(),
      },
    });
    adapter.commit({ service: "Dinner", days: "fri,sat", ...start });
    const next = onChange.mock.calls[0]![0] as QuickSetupDraft;
    expect(next.days).toEqual(shared);
    expect(next.services.map((s) => s.days)).toEqual([
      [6, 0],
      [5, 6],
    ]);
  });

  it("does not touch the week when the patch carries only schedule fields", () => {
    const { adapter, onChange, setName } = setup();
    adapter.commit({ name: "Summer 27" });
    expect(onChange).not.toHaveBeenCalled();
    expect(setName).toHaveBeenCalled();
  });
});
