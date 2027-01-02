/* eslint-disable @typescript-eslint/no-explicit-any */
import type * as RialtoModule from "@mattbutlerengineering/rialto";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ApiClientError } from "@mbe/api-client";
import { EventRequestBodySchema } from "@mbe/types/schemas";
import { EventRequestForm } from "./EventRequestForm.js";
import enUS from "../../i18n/catalogs/en-US.json";
import { localeRuntime } from "../../i18n/runtime.js";

vi.mock("@mattbutlerengineering/rialto", async () => ({
  Button: (await vi.importActual<typeof RialtoModule>("@mattbutlerengineering/rialto")).Button,
  Input: ({ label, error, hint, ref, ...props }: any) => (
    <div>
      <label>
        {label}
        <input ref={ref} aria-invalid={Boolean(error)} {...props} />
      </label>
      {hint && <span data-testid={error ? "field-error" : "field-hint"}>{hint}</span>}
    </div>
  ),
  TextArea: ({ label, error, hint, ...props }: any) => (
    <div>
      <label>
        {label}
        <textarea aria-invalid={Boolean(error)} {...props} />
      </label>
      {hint && <span data-testid={error ? "field-error" : "field-hint"}>{hint}</span>}
    </div>
  ),
  Select: ({ label, options, value, onChange }: any) => (
    <label>
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="" />
        {options.map((o: any) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  ),
  Alert: ({ children }: any) => <div role="alert">{children}</div>,
  Heading: ({ children }: any) => <h3>{children}</h3>,
  Text: ({ children }: any) => <p>{children}</p>,
}));

const copy = enUS.bookingWidget.eventRequest;
const requestEvent = vi.fn();
const api = { publicVenue: { requestEvent } } as any;

function renderForm(props: Partial<React.ComponentProps<typeof EventRequestForm>> = {}) {
  return render(
    <EventRequestForm
      api={api}
      venueSlug="the-oak-table"
      partySize={24}
      maxPartySize={10}
      date="2027-03-14"
      today="2027-01-10"
      {...props}
    />
  );
}

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function apiError(status: number, extra: Record<string, unknown> = {}) {
  return new ApiClientError({
    type: "about:blank",
    title: "Error",
    status,
    detail: "nope",
    ...extra,
  });
}

describe("EventRequestForm", () => {
  beforeEach(() => {
    requestEvent.mockReset();
  });

  it("does not send a date that has passed at the venue", () => {
    renderForm({ date: "2027-01-09" });
    fill(copy.name, "Ada Lovelace");
    fill(copy.email, "ada@example.com");
    fireEvent.click(screen.getByRole("button", { name: copy.submit }));

    const input = screen.getByLabelText(copy.date);
    expect(input.getAttribute("min")).toBe("2027-01-10");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText(copy.datePast)).toBeDefined();
    expect(requestEvent).not.toHaveBeenCalled();
  });

  // The selector's exact-size field can change it while the form is open (#14835).
  it("follows the selector's party size until the guest types their own", () => {
    const props = {
      api,
      venueSlug: "the-oak-table",
      maxPartySize: 25,
      date: "2027-03-14",
      today: "2027-01-10",
    };
    const { rerender } = render(<EventRequestForm {...props} partySize={30} />);
    rerender(<EventRequestForm {...props} partySize={45} />);
    expect(screen.getByLabelText(copy.partySize)).toHaveProperty("value", "45");
    fill(copy.partySize, "50");
    rerender(<EventRequestForm {...props} partySize={60} />);
    expect(screen.getByLabelText(copy.partySize)).toHaveProperty("value", "50");
  });

  it("names the venue maximum and the party size", () => {
    renderForm();
    expect(screen.getByText(copy.intro.replace("{{max}}", "10"))).toBeDefined();
    expect((screen.getByLabelText(copy.partySize) as HTMLInputElement).value).toBe("24");
  });

  it("sends the party size the guest entered, not the overflow default", async () => {
    requestEvent.mockResolvedValue({ id: "evr-1", status: "NEW" });
    renderForm({ partySize: 11 });
    fill(copy.name, "Ada");
    fill(copy.email, "ada@example.com");
    fill(copy.partySize, "40");
    fireEvent.click(screen.getByRole("button", { name: copy.submit }));

    await waitFor(() => expect(requestEvent).toHaveBeenCalledTimes(1));
    expect(requestEvent.mock.calls[0]![1].partySize).toBe(40);
  });

  it.each(["10", "0", "", "abc", "10001", "12.5"])(
    "shows an inline error and sends nothing for party size %j",
    (value) => {
      renderForm();
      fill(copy.name, "Ada");
      fill(copy.email, "ada@example.com");
      fill(copy.partySize, value);
      fireEvent.click(screen.getByRole("button", { name: copy.submit }));

      expect(screen.getByTestId("field-error").textContent).toBe(
        copy.partySizeInvalid.replace("{{min}}", "11").replace("{{max}}", "10000")
      );
      expect(requestEvent).not.toHaveBeenCalled();
    }
  );

  // Over these the server refuses the request, and the guest is not told why.
  const text = (length: number) => "a".repeat(length);
  it.each([
    ["guestName", enUS.bookingWidget.eventRequest.name, text],
    ["guestEmail", enUS.bookingWidget.eventRequest.email, (n: number) => "@b.co".padStart(n, "a")],
    ["guestPhone", enUS.bookingWidget.eventRequest.phone, (n: number) => "5551234".padEnd(n, "-")],
    ["occasion", enUS.bookingWidget.eventRequest.occasion, text],
    ["notes", enUS.bookingWidget.eventRequest.notes, text],
  ] as const)("caps %s at the longest value the server accepts", (field, label, valueOf) => {
    renderForm();
    // The label matches by prefix: a required field's text carries an asterisk.
    const control = screen.getByLabelText(label, { exact: false });
    const cap = Number(control.getAttribute("maxlength"));
    const schema = EventRequestBodySchema.shape[field];

    expect(schema.safeParse(valueOf(cap)).success).toBe(true);
    expect(schema.safeParse(valueOf(cap + 1)).success).toBe(false);
  });

  it("shows server phone and notes errors inline on a 422", async () => {
    requestEvent.mockRejectedValue(
      apiError(422, { errors: { guestPhone: "too long", notes: "too long" } })
    );
    renderForm();
    fill(copy.name, "Ada");
    fill(copy.email, "ada@example.com");
    fireEvent.click(screen.getByRole("button", { name: copy.submit }));

    await waitFor(() => expect(screen.getAllByTestId("field-error")).toHaveLength(2));
    const errors = screen.getAllByTestId("field-error").map((e) => e.textContent);
    expect(errors).toContain(copy.phoneInvalid);
    expect(errors).toContain(copy.notesInvalid);
  });

  it("submits the request and announces success in a live region", async () => {
    requestEvent.mockResolvedValue({ id: "evr-1", status: "NEW" });
    renderForm();
    fill(copy.name, " Ada Lovelace ");
    fill(copy.email, "ada@example.com");
    fill(copy.occasion, "Birthday");
    fireEvent.click(screen.getByRole("button", { name: copy.submit }));

    await waitFor(() => expect(requestEvent).toHaveBeenCalledTimes(1));
    expect(requestEvent).toHaveBeenCalledWith("the-oak-table", {
      guestName: "Ada Lovelace",
      guestEmail: "ada@example.com",
      partySize: 24,
      requestedDate: "2027-03-14",
      occasion: "Birthday",
      locale: "en-US",
    });
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain(copy.successHeading);
    expect(status.textContent).toContain("ada@example.com");
    expect(screen.queryByRole("button", { name: copy.submit })).toBeNull();
  });

  it("sends the page's language, for the emails that follow (#14896)", async () => {
    await act(async () => {
      await localeRuntime.i18n.changeLanguage("fr-CA");
    });
    try {
      requestEvent.mockResolvedValue({ id: "evr-1", status: "NEW" });
      const { container } = renderForm();
      const [name, email] = container.querySelectorAll("input");
      fireEvent.change(name!, { target: { value: "Ada" } });
      fireEvent.change(email!, { target: { value: "ada@example.com" } });
      fireEvent.submit(container.querySelector("form")!);
      await waitFor(() =>
        expect(requestEvent.mock.calls[0]?.[1]).toMatchObject({ locale: "fr-CA" })
      );
    } finally {
      await act(async () => {
        await localeRuntime.i18n.changeLanguage("en-US");
      });
    }
  });

  it("shows field errors inline and sends nothing for a missing name and email", () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: copy.submit }));

    const errors = screen.getAllByTestId("field-error").map((e) => e.textContent);
    expect(errors).toContain(copy.nameRequired);
    expect(errors).toContain(copy.emailRequired);
    expect(requestEvent).not.toHaveBeenCalled();
  });

  it("flags an invalid email inline", () => {
    renderForm();
    fill(copy.name, "Ada");
    fill(copy.email, "not-an-email");
    fireEvent.click(screen.getByRole("button", { name: copy.submit }));

    expect(screen.getByTestId("field-error").textContent).toBe(copy.emailInvalid);
    expect(requestEvent).not.toHaveBeenCalled();
  });

  it("shows a server field error inline on a 422", async () => {
    requestEvent.mockRejectedValue(apiError(422, { errors: { guestEmail: "Invalid email" } }));
    renderForm();
    fill(copy.name, "Ada");
    fill(copy.email, "ada@example.com");
    fireEvent.click(screen.getByRole("button", { name: copy.submit }));

    await waitFor(() =>
      expect(screen.getByTestId("field-error").textContent).toBe(copy.emailInvalid)
    );
    expect(screen.getByRole("button", { name: copy.submit })).toBeDefined();
  });

  it("flags a malformed phone inline and sends nothing", () => {
    renderForm();
    fill(copy.name, "Ada");
    fill(copy.email, "ada@example.com");
    fill(copy.phone, "call me");
    fireEvent.click(screen.getByRole("button", { name: copy.submit }));

    expect(screen.getByTestId("field-error").textContent).toBe(copy.phoneInvalid);
    expect(requestEvent).not.toHaveBeenCalled();
  });

  it("asks the guest to retry after a 429, keeping the form", async () => {
    requestEvent.mockRejectedValue(apiError(429));
    renderForm();
    fill(copy.name, "Ada");
    fill(copy.email, "ada@example.com");
    fireEvent.click(screen.getByRole("button", { name: copy.submit }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(copy.rateLimited);
    expect((screen.getByLabelText(copy.name) as HTMLInputElement).value).toBe("Ada");
  });

  it("announces any other failure as an alert", async () => {
    requestEvent.mockRejectedValue(apiError(500));
    renderForm();
    fill(copy.name, "Ada");
    fill(copy.email, "ada@example.com");
    fireEvent.click(screen.getByRole("button", { name: copy.submit }));

    expect((await screen.findByRole("alert")).textContent).toBe(copy.failed);
  });

  it("disables submit while sending so a double click sends once", async () => {
    let resolve!: (v: unknown) => void;
    requestEvent.mockReturnValue(new Promise((r) => (resolve = r)));
    renderForm();
    fill(copy.name, "Ada");
    fill(copy.email, "ada@example.com");
    const submit = screen.getByRole("button", { name: copy.submit });
    fireEvent.click(submit);
    fireEvent.click(screen.getByRole("button", { name: copy.submitting }));

    expect(requestEvent).toHaveBeenCalledTimes(1);
    resolve({ id: "evr-1", status: "NEW" });
    await screen.findByRole("status");
  });

  it("ignores synchronous double-taps before sending state commits and allows retry after failure", async () => {
    let rejectFirst!: (reason?: unknown) => void;
    const firstAttempt = new Promise<never>((_, reject) => {
      rejectFirst = reject;
    });
    requestEvent
      .mockImplementationOnce(() => firstAttempt)
      .mockResolvedValueOnce({ id: "evr-1", status: "NEW" });
    renderForm();
    fill(copy.name, "Ada");
    fill(copy.email, "ada@example.com");

    const submit = screen.getByRole("button", { name: copy.submit });
    act(() => {
      submit.click();
      submit.click();
    });

    expect(requestEvent).toHaveBeenCalledTimes(1);

    rejectFirst(apiError(500));
    await screen.findByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: copy.submit }));
    await waitFor(() => expect(requestEvent).toHaveBeenCalledTimes(2));
  });

  it("submits optional startTime and endTime when provided", async () => {
    requestEvent.mockResolvedValue({ id: "evr-1", status: "NEW" });
    renderForm();
    fill(copy.name, "Ada");
    fill(copy.email, "ada@example.com");
    fill(copy.startTime, "18:00");
    fill(copy.endTime, "22:00");
    fireEvent.click(screen.getByRole("button", { name: copy.submit }));

    await waitFor(() => expect(requestEvent).toHaveBeenCalledTimes(1));
    expect(requestEvent).toHaveBeenCalledWith(
      "the-oak-table",
      expect.objectContaining({ startTime: "18:00", endTime: "22:00" })
    );
  });

  it("sends an event that ends at midnight (#14423)", async () => {
    requestEvent.mockResolvedValue({ data: { id: "evr_1", status: "NEW" } });
    renderForm();
    fill(copy.name, "Ada");
    fill(copy.email, "ada@example.com");
    fill(copy.startTime, "19:00");
    fill(copy.endTime, "00:00");
    fireEvent.click(screen.getByRole("button", { name: copy.submit }));

    await waitFor(() =>
      expect(requestEvent).toHaveBeenCalledWith(
        "the-oak-table",
        expect.objectContaining({ startTime: "19:00", endTime: "00:00" })
      )
    );
  });

  it("flags endTime before startTime inline and sends nothing", () => {
    renderForm();
    fill(copy.name, "Ada");
    fill(copy.email, "ada@example.com");
    fill(copy.startTime, "21:00");
    fill(copy.endTime, "19:00");
    fireEvent.click(screen.getByRole("button", { name: copy.submit }));

    expect(screen.getByTestId("field-error").textContent).toBe(copy.endTimeAfterStart);
    expect(requestEvent).not.toHaveBeenCalled();
  });
});
