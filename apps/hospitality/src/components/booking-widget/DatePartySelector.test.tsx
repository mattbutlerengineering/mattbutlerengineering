/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, within, cleanup } from "@testing-library/react";
import { DatePartySelector } from "./DatePartySelector.js";
import React from "react";

vi.mock("@mattbutlerengineering/rialto", async (importActual) => ({
  Calendar: (await importActual<Record<string, React.ComponentType<any>>>()).Calendar,
  Text: (await importActual<Record<string, React.ComponentType<any>>>()).Text,
  Input: (props: any) => {
    const id = props.id || props.label?.replace(/\s+/g, "-").toLowerCase() || "input";
    return (
      <div>
        <label htmlFor={id}>{props.label}</label>
        <input
          id={id}
          type={props.type}
          value={props.value}
          min={props.min}
          max={props.max}
          onChange={(e) => props.onChange?.({ target: { value: e.target.value } })}
          onBlur={props.onBlur}
          onKeyDown={props.onKeyDown}
        />
        {props.hint && <span>{props.hint}</span>}
      </div>
    );
  },
  Button: ({ children, ...props }: { children: React.ReactNode } & Record<string, unknown>) => (
    <button {...props}>{children}</button>
  ),
  Select: ({
    label,
    hint,
    value,
    onChange,
    options = [],
  }: {
    label?: string;
    hint?: string;
    value?: string;
    onChange?: (value: string) => void;
    options?: Array<{ value: string; label: string }>;
  }) => {
    const id = label?.replace(/\s+/g, "-").toLowerCase() || "select";
    return (
      <div>
        <label htmlFor={id}>{label}</label>
        <select id={id} value={value ?? ""} onChange={(e) => onChange?.(e.target.value)}>
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        {hint && <p>{hint}</p>}
      </div>
    );
  },
}));

vi.mock("./EventRequestForm.js", () => ({
  EventRequestForm: (props: { partySize: number; maxPartySize: number; date: string | null }) => (
    <div data-testid="event-request-form">
      {props.partySize}/{props.maxPartySize}/{props.date}
    </div>
  ),
}));

/** Queries scoped to the party-size group, so calendar day numbers never collide. */
function party() {
  return within(screen.getByRole("group", { name: /party size/i }));
}

function dayCell(iso: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[data-date="${iso}"]`);
  if (!el) throw new Error(`No day cell for ${iso}`);
  return el;
}

describe("DatePartySelector", () => {
  const defaultProps = {
    selectedDate: null as string | null,
    partySize: 2,
    onDateChange: vi.fn(),
    onPartySizeChange: vi.fn(),
    onNext: vi.fn(),
  };

  it("renders date input and party size options", () => {
    render(<DatePartySelector {...defaultProps} />);
    expect(screen.getByRole("grid")).toBeDefined();
    expect(screen.getByText("Party Size")).toBeDefined();
  });

  it("groups party size buttons under an accessible group name", () => {
    render(<DatePartySelector {...defaultProps} />);
    expect(screen.getByRole("group", { name: /party size/i })).toBeDefined();
  });

  it("renders party size buttons 1-8 by default", () => {
    render(<DatePartySelector {...defaultProps} />);
    for (let i = 1; i <= 8; i++) {
      expect(party().getByText(String(i))).toBeDefined();
    }
  });

  it("limits party size options to maxPartySize", () => {
    render(<DatePartySelector {...defaultProps} maxPartySize={4} />);
    expect(party().getByText("4")).toBeDefined();
    expect(party().queryByText("5")).toBeNull();
  });

  // #4979: the option grid used to be a hardcoded 1-8 array filtered down —
  // never expanded — so a venue with a real cap above 8 silently turned away
  // parties of 9-12 with no way to select them at all.
  it("renders party size buttons beyond 8 when the venue's maxPartySize is higher", () => {
    render(<DatePartySelector {...defaultProps} maxPartySize={12} />);
    for (let i = 1; i <= 12; i++) {
      expect(party().getByText(String(i))).toBeDefined();
    }
  });

  it("disables 'Find Available Times' when no date is selected", () => {
    render(<DatePartySelector {...defaultProps} selectedDate={null} />);
    const btn = screen.getByText("Find Available Times");
    expect(btn).toHaveProperty("disabled", true);
  });

  it("enables 'Find Available Times' when date is selected", () => {
    render(<DatePartySelector {...defaultProps} selectedDate="2026-05-20" minDate="2020-01-01" />);
    const btn = screen.getByText("Find Available Times");
    expect(btn).toHaveProperty("disabled", false);
  });

  // #4981: the date input's `min` attribute only guides the native picker —
  // a typed (or pasted) past date must still be rejected by canProceed.
  it("disables 'Find Available Times' when the selected date is before minDate", () => {
    render(<DatePartySelector {...defaultProps} selectedDate="2026-05-19" minDate="2026-05-20" />);
    const btn = screen.getByText("Find Available Times");
    expect(btn).toHaveProperty("disabled", true);
  });

  it("shows a hint explaining why the CTA is disabled for a past date", () => {
    render(<DatePartySelector {...defaultProps} selectedDate="2026-05-19" minDate="2026-05-20" />);
    expect(screen.getByText(/choose a date from today onward/i)).toBeDefined();
  });

  it("does not show the date hint once a valid date is selected", () => {
    render(<DatePartySelector {...defaultProps} selectedDate="2026-05-20" minDate="2026-05-20" />);
    expect(screen.queryByText(/choose a date from today onward/i)).toBeNull();
  });

  // CLAUDE.md: "Uses Rialto components exclusively" / "no raw <button>, <input>, <select> in
  // pages". A bare <span>/<p> here renders with none of Text's touch-target, focus-ring or
  // token styling; Text's own base CSS-module class (built as `_text_<hash>`, Text.module.css
  // `.text`) only appears when the guest-facing party-size label and the disabled-CTA hint
  // actually render through rialto's Text, not a raw element with the same visible copy.
  it("renders the party-size label and the disabled-CTA hint with the rialto Text component, not a raw <span>/<p>", () => {
    render(<DatePartySelector {...defaultProps} selectedDate="2026-05-19" minDate="2026-05-20" />);
    const partySizeLabel = document.getElementById("party-size-label");
    expect(partySizeLabel?.className).toMatch(/\b_text_/);
    const hint = screen.getByText(/choose a date from today onward/i);
    expect(hint.className).toMatch(/\b_text_/);
  });

  it("calls onDateChange when date is changed", () => {
    const onDateChange = vi.fn();
    render(
      <DatePartySelector
        {...defaultProps}
        selectedDate="2026-05-20"
        minDate="2026-05-01"
        maxDate="2026-06-30"
        onDateChange={onDateChange}
      />
    );
    fireEvent.click(dayCell("2026-05-25"));
    expect(onDateChange).toHaveBeenCalledWith("2026-05-25");
  });

  it("calls onPartySizeChange when party size button is clicked", () => {
    const onPartySizeChange = vi.fn();
    render(<DatePartySelector {...defaultProps} onPartySizeChange={onPartySizeChange} />);
    fireEvent.click(party().getByText("4"));
    expect(onPartySizeChange).toHaveBeenCalledWith(4);
  });

  it("marks selected party size with aria-pressed", () => {
    render(<DatePartySelector {...defaultProps} partySize={3} />);
    const btn3 = party().getByText("3");
    expect(btn3.getAttribute("aria-pressed")).toBe("true");
    const btn4 = party().getByText("4");
    expect(btn4.getAttribute("aria-pressed")).toBe("false");
  });

  it("calls onNext when submit button is clicked", () => {
    const onNext = vi.fn();
    render(
      <DatePartySelector
        {...defaultProps}
        selectedDate="2026-05-20"
        minDate="2020-01-01"
        onNext={onNext}
      />
    );
    fireEvent.click(screen.getByText("Find Available Times"));
    expect(onNext).toHaveBeenCalled();
  });

  it("renders date range inputs when enableDateRange is true", () => {
    const onEndDateChange = vi.fn();
    render(
      <DatePartySelector
        {...defaultProps}
        enableDateRange={true}
        selectedDate="2026-05-20"
        selectedEndDate="2026-05-25"
        onEndDateChange={onEndDateChange}
      />
    );
    expect(screen.getByLabelText("Start Date")).toBeDefined();
    expect(screen.getByLabelText("End Date")).toBeDefined();
  });

  it("calls onEndDateChange when end date input changes", () => {
    const onEndDateChange = vi.fn();
    render(
      <DatePartySelector
        {...defaultProps}
        enableDateRange={true}
        selectedDate="2026-05-20"
        selectedEndDate=""
        onEndDateChange={onEndDateChange}
      />
    );
    fireEvent.change(screen.getByLabelText("End Date"), { target: { value: "2026-05-28" } });
    expect(onEndDateChange).toHaveBeenCalledWith("2026-05-28");
  });

  it("does not render end date input when enableDateRange is true but onEndDateChange is not provided", () => {
    render(
      <DatePartySelector {...defaultProps} enableDateRange={true} selectedDate="2026-05-20" />
    );
    expect(screen.getByLabelText("Start Date")).toBeDefined();
    expect(screen.queryByLabelText("End Date")).toBeNull();
  });

  // #4979: parties who genuinely exceed the venue's real cap need a reachable
  // way to say so, and a real number to call — not a sentence that renders
  // only for a size nobody can ever select.
  describe("parties larger than maxPartySize", () => {
    it("renders a reachable overflow option beyond maxPartySize", () => {
      render(<DatePartySelector {...defaultProps} maxPartySize={8} />);
      expect(screen.getByText("8+")).toBeDefined();
    });

    it("selects an overflow party size when the overflow option is clicked", () => {
      const onPartySizeChange = vi.fn();
      render(
        <DatePartySelector
          {...defaultProps}
          maxPartySize={8}
          onPartySizeChange={onPartySizeChange}
        />
      );
      fireEvent.click(screen.getByText("8+"));
      expect(onPartySizeChange).toHaveBeenCalledWith(9);
    });

    it("renders the venue phone as a tel: link when the party exceeds maxPartySize", () => {
      render(
        <DatePartySelector {...defaultProps} maxPartySize={8} partySize={9} phone="+1-555-0100" />
      );
      const link = screen.getByText("+1-555-0100");
      expect(link.closest("a")?.getAttribute("href")).toBe("tel:+1-555-0100");
    });

    it("falls back to a generic contact message when no phone is configured", () => {
      render(<DatePartySelector {...defaultProps} maxPartySize={8} partySize={9} />);
      expect(screen.getByText(/contact the venue directly/i)).toBeDefined();
      expect(screen.queryByRole("link")).toBeNull();
    });

    it("disables 'Find Available Times' when the overflow option is selected", () => {
      render(
        <DatePartySelector
          {...defaultProps}
          maxPartySize={8}
          partySize={9}
          selectedDate="2026-05-20"
        />
      );
      const btn = screen.getByText("Find Available Times");
      expect(btn).toHaveProperty("disabled", true);
    });
  });

  // #4979 reintroduced at the 20-button render cap: a venue's real maxPartySize can exceed
  // MAX_RENDERED_PARTY_SIZE_BUTTONS, but the overflow option always jumped straight to
  // maxPartySize + 1 — a size that is by definition over the limit — so a party the venue
  // actually allows (e.g. 21 of 25) could never be selected without calling the venue.
  describe("maxPartySize beyond the rendered button cap", () => {
    it("selects the first unreachable size, not maxPartySize + 1, when the overflow option is clicked", () => {
      const onPartySizeChange = vi.fn();
      render(
        <DatePartySelector
          {...defaultProps}
          maxPartySize={25}
          onPartySizeChange={onPartySizeChange}
        />
      );
      fireEvent.click(screen.getByText("20+"));
      expect(onPartySizeChange).toHaveBeenCalledWith(21);
    });

    it("enables 'Find Available Times' for an overflow size still within maxPartySize", () => {
      render(
        <DatePartySelector
          {...defaultProps}
          maxPartySize={25}
          partySize={21}
          selectedDate="2026-05-20"
          minDate="2020-01-01"
        />
      );
      const btn = screen.getByText("Find Available Times");
      expect(btn).toHaveProperty("disabled", false);
    });

    it("does not show the 'call the venue' note for an overflow size still within maxPartySize", () => {
      render(<DatePartySelector {...defaultProps} maxPartySize={25} partySize={21} />);
      expect(screen.queryByText(/contact the venue directly/i)).toBeNull();
    });

    // The overflow button only ever sets 21, so 22 and up need a field of their own (#14835).
    const typeSize = (props: Partial<React.ComponentProps<typeof DatePartySelector>>) => {
      const onPartySizeChange = vi.fn();
      render(
        <DatePartySelector
          {...defaultProps}
          maxPartySize={25}
          partySize={21}
          selectedDate="2026-05-20"
          minDate="2020-01-01"
          {...props}
          onPartySizeChange={onPartySizeChange}
        />
      );
      const field = screen.getByRole("textbox", { name: "Party Size" });
      const type = (text: string) => {
        for (let end = 1; end <= text.length; end += 1) {
          fireEvent.change(field, { target: { value: text.slice(0, end) } });
        }
      };
      return { field, type, onPartySizeChange };
    };

    it.each([
      [25, "23"],
      [null, "23"],
      [25, "250"],
      [25, "8"],
    ])("takes the whole typed size (maxPartySize %s, %s)", (max, text) => {
      const { field, type, onPartySizeChange } = typeSize({ maxPartySize: max });
      type(text);
      expect(onPartySizeChange).not.toHaveBeenCalled();
      fireEvent.blur(field);
      expect(onPartySizeChange.mock.calls).toEqual([[Number(text)]]);
    });

    it("takes the typed size on Enter", () => {
      const { field, type, onPartySizeChange } = typeSize({});
      type("24");
      fireEvent.keyDown(field, { key: "Enter" });
      expect(onPartySizeChange).toHaveBeenCalledWith(24);
    });

    it.each([
      [25, ""],
      [25, "20000"],
      [null, "150"],
    ])("explains an unusable size and waits (maxPartySize %s, '%s')", (max, text) => {
      const { field, onPartySizeChange } = typeSize({ maxPartySize: max });
      fireEvent.change(field, { target: { value: text } });
      fireEvent.blur(field);
      expect(onPartySizeChange).not.toHaveBeenCalled();
      expect(screen.getByText(/enter a whole number of guests/i)).toBeDefined();
      expect(screen.getByText("Find Available Times")).toHaveProperty("disabled", true);
    });

    it("has no size field when every size up to the maximum has a button", () => {
      render(<DatePartySelector {...defaultProps} maxPartySize={8} partySize={9} />);
      expect(screen.queryByRole("textbox", { name: "Party Size" })).toBeNull();
    });

    // Change-booking's floor on how far a guest may shrink a party (#4979 / ChangeBookingDialog):
    // once minPartySize forces the typed field (because it exceeds the rendered button cap too),
    // that field must refuse a size below the floor the same way it already refuses one above
    // typedSizeLimit — not silently commit it and leave the guest with only the unrelated
    // "choose a date" hint to explain the disabled button.
    it("explains an unusable size below minPartySize and waits", () => {
      const { field, onPartySizeChange } = typeSize({ minPartySize: 23 });
      fireEvent.change(field, { target: { value: "15" } });
      fireEvent.blur(field);
      expect(onPartySizeChange).not.toHaveBeenCalled();
      expect(screen.getByText(/enter a whole number of guests from 23 to/i)).toBeDefined();
      expect(screen.getByText("Find Available Times")).toHaveProperty("disabled", true);
    });

    it("still takes a typed size at or above minPartySize", () => {
      const { field, type, onPartySizeChange } = typeSize({ minPartySize: 23 });
      type("23");
      fireEvent.blur(field);
      expect(onPartySizeChange).toHaveBeenCalledWith(23);
    });
  });

  // A caller that knows there is genuinely no cap (e.g. the change-booking dialog, when the
  // venue never configured a party-size-change limit) passes maxPartySize={null} to say so.
  // Omitting the prop still means "unknown, use the fresh-booking default of 8" — the two must
  // not collapse to the same behavior, or a guest's own already-confirmed party size reads as
  // "too big" with no way to change it.
  describe("maxPartySize={null} (explicitly uncapped)", () => {
    it("does not treat a party above the default of 8 as overflow", () => {
      render(<DatePartySelector {...defaultProps} maxPartySize={null} partySize={10} />);
      expect(screen.queryByText(/contact the venue directly/i)).toBeNull();
    });

    it("enables 'Find Available Times' for a party above the default of 8", () => {
      render(
        <DatePartySelector
          {...defaultProps}
          maxPartySize={null}
          partySize={10}
          selectedDate="2026-05-20"
          minDate="2020-01-01"
        />
      );
      const btn = screen.getByText("Find Available Times");
      expect(btn).toHaveProperty("disabled", false);
    });

    it("still renders a reachable overflow option at the 20-button render cap", () => {
      const onPartySizeChange = vi.fn();
      render(
        <DatePartySelector
          {...defaultProps}
          maxPartySize={null}
          onPartySizeChange={onPartySizeChange}
        />
      );
      fireEvent.click(screen.getByText("20+"));
      expect(onPartySizeChange).toHaveBeenCalledWith(21);
    });

    it("does not show the 'call the venue' note even past the render cap", () => {
      render(<DatePartySelector {...defaultProps} maxPartySize={null} partySize={21} />);
      expect(screen.queryByText(/contact the venue directly/i)).toBeNull();
    });
  });

  // #4981: "today" for the min-date bound must track the venue's clock, not
  // the guest's device or a UTC midnight boundary.
  describe("venueTimezone", () => {
    it("disables dates before today on the venue's clock", () => {
      vi.useFakeTimers();
      // 2026-01-01T04:30:00Z is still 2025-12-31 in America/Los_Angeles.
      vi.setSystemTime(new Date("2026-01-01T04:30:00Z"));
      try {
        render(<DatePartySelector {...defaultProps} venueTimezone="America/Los_Angeles" />);
        expect(dayCell("2025-12-30").getAttribute("aria-disabled")).toBe("true");
        expect(dayCell("2025-12-31").getAttribute("aria-disabled")).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });
  });
  describe("closed dates (ux.md F9.1)", () => {
    it("clears the guest message once focus leaves the calendar", () => {
      render(
        <DatePartySelector
          {...defaultProps}
          selectedDate="2026-12-20"
          minDate="2026-12-01"
          maxDate="2026-12-31"
          closedDates={{ "2026-12-24": "Closed for a private event" }}
        />
      );
      fireEvent.focus(dayCell("2026-12-24"));
      expect(screen.getByRole("status").textContent).toContain("Closed for a private event");
      fireEvent.blur(dayCell("2026-12-24"), { relatedTarget: null });
      expect(screen.getByRole("status").textContent).toBe("");
    });

    it("keeps the message while focus moves between days of the calendar", () => {
      render(
        <DatePartySelector
          {...defaultProps}
          selectedDate="2026-12-20"
          minDate="2026-12-01"
          maxDate="2026-12-31"
          closedDates={{ "2026-12-24": "Closed for a private event" }}
        />
      );
      fireEvent.focus(dayCell("2026-12-24"));
      fireEvent.blur(dayCell("2026-12-24"), { relatedTarget: dayCell("2026-12-25") });
      expect(screen.getByRole("status").textContent).toContain("Closed for a private event");
    });

    const closedProps = {
      ...defaultProps,
      selectedDate: "2026-12-20",
      minDate: "2026-12-01",
      maxDate: "2026-12-31",
      closedDates: { "2026-12-24": "Closed for a private event" },
    };

    it("disables a closed date and names the reason", () => {
      const onDateChange = vi.fn();
      render(<DatePartySelector {...closedProps} onDateChange={onDateChange} />);
      const closed = dayCell("2026-12-24");
      expect(closed.getAttribute("aria-disabled")).toBe("true");
      expect(closed.getAttribute("aria-label")).toMatch(/closed.*Closed for a private event/);
      fireEvent.click(closed);
      expect(onDateChange).not.toHaveBeenCalled();
    });

    it("gives an open date its full weekday and month as its accessible name", () => {
      render(<DatePartySelector {...closedProps} />);
      expect(dayCell("2026-12-23").getAttribute("aria-label")).toBe("Wednesday, December 23");
    });

    it("shows the guest message below the calendar while a closed date is focused", () => {
      render(<DatePartySelector {...closedProps} />);
      expect(screen.queryByText("Closed for a private event")).toBeNull();
      fireEvent.focus(dayCell("2026-12-24"));
      expect(screen.getByRole("status").textContent).toContain("Closed for a private event");
    });

    // Safari and touch give a pressed day no focus, so a press alone must name the reason.
    it("shows the guest message when a closed date is tapped without taking focus, and clears it on an open one", () => {
      render(<DatePartySelector {...closedProps} />);
      fireEvent.click(dayCell("2026-12-24"));
      expect(screen.getByRole("status").textContent).toContain("Closed for a private event");
      fireEvent.click(dayCell("2026-12-23"));
      expect(screen.getByRole("status").textContent).toBe("");
    });
  });

  describe("booking horizon month bounds", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    function renderOn(day: Date, maxDate: string) {
      vi.useFakeTimers();
      vi.setSystemTime(day);
      render(<DatePartySelector {...defaultProps} maxDate={maxDate} />);
    }

    it("disables the previous month on the current month and the next month past the horizon", () => {
      // 9 Dec 2026, bookable through 8 Jan 2027 (30 days). November is entirely
      // before today; February is entirely after the horizon.
      renderOn(new Date(2026, 11, 9, 12, 0, 0), "2027-01-08");
      const previous = screen.getByRole("button", { name: /previous month/i });
      const next = screen.getByRole("button", { name: /next month/i });
      expect(previous).toHaveProperty("disabled", true);
      expect(next).toHaveProperty("disabled", false);
      expect(dayCell("2026-12-08").getAttribute("aria-disabled")).toBe("true");
      expect(dayCell("2026-12-09").getAttribute("aria-disabled")).toBeNull();

      fireEvent.click(next);
      expect(screen.getByRole("grid").getAttribute("aria-label")).toMatch(/January\s+2027/);
      expect(screen.getByRole("button", { name: /next month/i })).toHaveProperty("disabled", true);
      expect(screen.getByRole("button", { name: /previous month/i })).toHaveProperty(
        "disabled",
        false
      );
      expect(dayCell("2027-01-08").getAttribute("aria-disabled")).toBeNull();
      expect(dayCell("2027-01-09").getAttribute("aria-disabled")).toBe("true");

      fireEvent.click(screen.getByRole("button", { name: /next month/i }));
      expect(screen.getByRole("grid").getAttribute("aria-label")).toMatch(/January\s+2027/);
    });

    it("keeps keyboard month changes inside the horizon, including onto a closed day", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 11, 9, 12, 0, 0));
      render(
        <DatePartySelector
          {...defaultProps}
          maxDate="2027-01-08"
          closedDates={{ "2026-12-14": "Closed for a private event" }}
        />
      );
      const grid = screen.getByRole("grid");
      fireEvent.keyDown(grid, { key: "ArrowLeft" });
      // Today is the earliest day; ArrowLeft does not open November.
      expect(dayCell("2026-12-09").getAttribute("tabindex")).toBe("0");
      expect(screen.getByRole("grid").getAttribute("aria-label")).toMatch(/December\s+2026/);

      for (let step = 0; step < 5; step += 1) fireEvent.keyDown(grid, { key: "ArrowRight" });
      expect(dayCell("2026-12-14").getAttribute("tabindex")).toBe("0");
      expect(dayCell("2026-12-14").getAttribute("aria-disabled")).toBe("true");

      fireEvent.keyDown(grid, { key: "PageDown" });
      expect(screen.getByRole("grid").getAttribute("aria-label")).toMatch(/January\s+2027/);
      expect(dayCell("2027-01-08").getAttribute("tabindex")).toBe("0");
      fireEvent.keyDown(grid, { key: "PageDown" });
      expect(dayCell("2027-01-08").getAttribute("tabindex")).toBe("0");
      expect(screen.getByRole("button", { name: /next month/i })).toHaveProperty("disabled", true);
    });
  });

  describe("closedDatesCoverageEnd (#11476-shaped)", () => {
    const weeklyClosedSunday = {
      sunday: { open: "00:00", close: "00:00", closed: true },
    };

    it("trusts an empty feed within its covered range, even over a weekly closed day", () => {
      render(
        <DatePartySelector
          {...defaultProps}
          selectedDate="2026-12-20"
          minDate="2026-12-01"
          maxDate="2026-12-31"
          closedDates={{}}
          fallbackOperatingHours={weeklyClosedSunday}
          closedDatesCoverageEnd="2026-12-10"
        />
      );
      // 2026-12-06 is a Sunday within the feed's covered range; the feed found
      // no closure for it, so that wins over the weekly rule.
      expect(dayCell("2026-12-06").getAttribute("aria-disabled")).toBeNull();
    });

    it("still disables a weekly closed day past what the feed covered", () => {
      render(
        <DatePartySelector
          {...defaultProps}
          selectedDate="2026-12-20"
          minDate="2026-12-01"
          maxDate="2026-12-31"
          closedDates={{}}
          fallbackOperatingHours={weeklyClosedSunday}
          closedDatesCoverageEnd="2026-12-10"
        />
      );
      // 2026-12-13 is a Sunday past the feed's covered range: never confirmed
      // open or closed, so the weekly rule still protects it.
      expect(dayCell("2026-12-13").getAttribute("aria-disabled")).toBe("true");
    });
  });

  describe("oversized party with a request path (The Big Table)", () => {
    const api = { publicVenue: { requestEvent: vi.fn() } } as any;
    const props = {
      ...defaultProps,
      selectedDate: "2026-12-20",
      maxPartySize: 10,
      phone: "+15550001111",
      api,
      venueSlug: "the-oak-table",
    };

    afterEach(() => cleanup());

    it("shows the event request form instead of the call-us copy and hides the disabled Find Available Times CTA (#12869)", () => {
      render(<DatePartySelector {...props} partySize={24} />);
      expect(screen.getByTestId("event-request-form").textContent).toBe("24/10/2026-12-20");
      expect(screen.queryByText(/call us/i)).toBeNull();
      expect(screen.queryByText(/contact the venue directly/i)).toBeNull();
      expect(screen.queryByText("Find Available Times")).toBeNull();
    });

    it("does not show the form at or below the venue maximum", () => {
      render(<DatePartySelector {...props} partySize={10} />);
      expect(screen.queryByTestId("event-request-form")).toBeNull();
    });

    it("keeps the contact note when there is no request path (staff flows)", () => {
      render(<DatePartySelector {...defaultProps} maxPartySize={10} partySize={24} />);
      expect(screen.getByText(/contact the venue directly/i)).toBeDefined();
    });
  });

  describe("optional preferred time and acceptable window (#13119)", () => {
    afterEach(() => cleanup());

    it("hides the selectors when the caller does not opt in", () => {
      render(<DatePartySelector {...defaultProps} selectedDate="2026-12-20" />);
      expect(screen.queryByLabelText(/preferred time/i)).toBeNull();
      expect(screen.queryByLabelText(/how close is good/i)).toBeNull();
    });

    it("defaults to Any time, keeps window hidden until a time is chosen, and explains fallback visibility", () => {
      const onPreferredTimeChange = vi.fn();
      const onAcceptableWindowMinutesChange = vi.fn();
      render(
        <DatePartySelector
          {...defaultProps}
          selectedDate="2026-12-20"
          preferredTime={null}
          acceptableWindowMinutes={30}
          onPreferredTimeChange={onPreferredTimeChange}
          onAcceptableWindowMinutesChange={onAcceptableWindowMinutesChange}
        />
      );

      const timeSelect = screen.getByLabelText(/preferred time/i) as HTMLSelectElement;
      expect(timeSelect.value).toBe("");
      expect(screen.getByText(/still show every open time/i)).toBeDefined();
      expect(screen.queryByLabelText(/how close is good/i)).toBeNull();

      fireEvent.change(timeSelect, { target: { value: "19:00" } });
      expect(onPreferredTimeChange).toHaveBeenCalledWith("19:00");
    });

    it("shows the acceptable window once a preferred time is selected and clears back to null", () => {
      const onPreferredTimeChange = vi.fn();
      const onAcceptableWindowMinutesChange = vi.fn();
      render(
        <DatePartySelector
          {...defaultProps}
          selectedDate="2026-12-20"
          preferredTime="19:00"
          acceptableWindowMinutes={30}
          onPreferredTimeChange={onPreferredTimeChange}
          onAcceptableWindowMinutesChange={onAcceptableWindowMinutesChange}
        />
      );

      const windowSelect = screen.getByLabelText(/how close is good/i) as HTMLSelectElement;
      expect(windowSelect.value).toBe("30");

      fireEvent.change(windowSelect, { target: { value: "15" } });
      expect(onAcceptableWindowMinutesChange).toHaveBeenCalledWith(15);

      const timeSelect = screen.getByLabelText(/preferred time/i);
      fireEvent.change(timeSelect, { target: { value: "" } });
      expect(onPreferredTimeChange).toHaveBeenCalledWith(null);
    });
  });
});
