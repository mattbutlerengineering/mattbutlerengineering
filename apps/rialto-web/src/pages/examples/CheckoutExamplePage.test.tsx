import { afterEach, describe, it, expect, vi } from "vitest";
import { act, render, screen, fireEvent, within } from "@testing-library/react";
import type { ChangeEvent, ElementType, ReactNode, Ref } from "react";
import {
  CheckoutExamplePage,
  ORDER_LINE_ITEMS,
  DECLINE_CARD_NUMBER,
  formatMoney,
  lineItemTotalCents,
  subtotalCents,
  taxCents,
  totalCents,
  validatePayment,
} from "./CheckoutExamplePage.js";

// ---------------------------------------------------------------------------
// Behavioral mock of @mattbutlerengineering/rialto.
//
// The real package resolves to an unbuilt dist in the worktree, so — like every
// other app test — we stub it. Stubs preserve the semantics the assertions rely
// on: Input round-trips value/onChange keyed by label and renders its hint as a
// queryable note (error or not), Text honors `as` and forwards ref/tabIndex so
// a result heading can take focus, Card renders its title as a real heading so
// section names are queryable by role, Button forwards clicks/type/isLoading so
// the submit flow and pending state are exercised for real, DataList renders
// queryable dt/dd pairs, and Alert exposes the WAI-ARIA alert region.
// ---------------------------------------------------------------------------

vi.mock("@mattbutlerengineering/rialto", () => {
  const Text = ({
    as,
    id,
    tabIndex,
    className,
    ref,
    children,
  }: {
    as?: ElementType;
    id?: string;
    tabIndex?: number;
    className?: string;
    ref?: Ref<HTMLElement>;
    children?: ReactNode;
  }) => {
    const Tag = as ?? "p";
    return (
      <Tag ref={ref} id={id} tabIndex={tabIndex} className={className}>
        {children}
      </Tag>
    );
  };
  const Stack = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const Divider = () => <hr />;
  const Card = ({
    title,
    headingLevel = 3,
    children,
  }: {
    title?: string;
    headingLevel?: number;
    children?: ReactNode;
  }) => {
    const Heading = `h${headingLevel}` as "h3";
    return (
      <section>
        {title && <Heading>{title}</Heading>}
        {children}
      </section>
    );
  };
  const Badge = ({ children, variant = "neutral" }: { children?: ReactNode; variant?: string }) => (
    <span data-testid="badge" data-variant={variant}>
      {children}
    </span>
  );
  const Alert = ({
    variant = "info",
    title,
    children,
  }: {
    variant?: string;
    title?: string;
    children?: ReactNode;
  }) => (
    <div role={variant === "error" ? "alert" : "status"} data-variant={variant}>
      {title && <p>{title}</p>}
      {children}
    </div>
  );
  const Button = ({
    children,
    variant = "secondary",
    onClick,
    disabled,
    type = "button",
    isLoading,
    loadingText,
  }: {
    children?: ReactNode;
    variant?: string;
    onClick?: () => void;
    disabled?: boolean;
    type?: "button" | "submit";
    isLoading?: boolean;
    loadingText?: string;
  }) => (
    <button
      type={type}
      data-variant={variant}
      onClick={onClick}
      disabled={disabled || isLoading}
      aria-busy={isLoading || undefined}
    >
      {isLoading && loadingText ? loadingText : children}
    </button>
  );
  const Input = ({
    label,
    value,
    onChange,
    error,
    hint,
    placeholder,
  }: {
    label?: string;
    value?: string;
    onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
    error?: boolean;
    hint?: string;
    placeholder?: string;
  }) => (
    <label>
      {label}
      <input
        aria-label={label}
        value={value}
        placeholder={placeholder}
        onChange={onChange}
        aria-invalid={error}
      />
      {hint ? <span role="note">{hint}</span> : null}
    </label>
  );
  const DataList = ({ items }: { items: { label: string; value: ReactNode }[] }) => (
    <dl>
      {items.map((item) => (
        <div key={item.label}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
  return { Text, Stack, Divider, Card, Badge, Alert, Button, Input, DataList };
});

/* ── Helpers ─────────────────────────────────── */

function setField(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function fillValidPayment(cardNumber = "4242 4242 4242 4242") {
  setField("Name on card", "Ada Lovelace");
  setField("Card number", cardNumber);
  setField("Expiry (MM/YY)", "08/28");
  setField("Security code", "123");
}

function submit() {
  const button = screen.getByRole("button", { name: /^pay /i });
  fireEvent.click(button);
  return button;
}

const SIMULATED_SUBMIT_DELAY_MS = 600;

afterEach(() => {
  vi.useRealTimers();
});

/* ── Pure helpers ────────────────────────────── */

describe("CheckoutExamplePage — money + validation helpers", () => {
  it("computes each line item total from integer cents with no floating-point arithmetic", () => {
    for (const item of ORDER_LINE_ITEMS) {
      expect(lineItemTotalCents(item)).toBe(item.quantity * item.unitPriceCents);
      expect(Number.isInteger(lineItemTotalCents(item))).toBe(true);
    }
  });

  it("subtotal is the sum of every line item total", () => {
    const expected = ORDER_LINE_ITEMS.reduce((sum, item) => sum + lineItemTotalCents(item), 0);
    expect(subtotalCents(ORDER_LINE_ITEMS)).toBe(expected);
  });

  it("total is subtotal plus tax, all in integer cents", () => {
    const subtotal = subtotalCents(ORDER_LINE_ITEMS);
    const tax = taxCents(ORDER_LINE_ITEMS);
    expect(Number.isInteger(tax)).toBe(true);
    expect(totalCents(ORDER_LINE_ITEMS)).toBe(subtotal + tax);
  });

  it("formatMoney renders integer cents as a localized USD string", () => {
    expect(formatMoney(174000)).toBe("$1,740.00");
    expect(formatMoney(0)).toBe("$0.00");
  });

  it("validatePayment flags every empty field", () => {
    const errors = validatePayment({ cardName: "", cardNumber: "", expiry: "", cvc: "" });
    expect(errors.cardName).toBeTruthy();
    expect(errors.cardNumber).toBeTruthy();
    expect(errors.expiry).toBeTruthy();
    expect(errors.cvc).toBeTruthy();
  });

  it("validatePayment passes a fully valid demo card", () => {
    const errors = validatePayment(
      {
        cardName: "Ada Lovelace",
        cardNumber: "4242 4242 4242 4242",
        expiry: "08/28",
        cvc: "123",
      },
      new Date(2026, 10, 4)
    );
    expect(errors).toEqual({});
  });

  it("validatePayment rejects an expiry month that has already ended", () => {
    const now = new Date(2026, 10, 4);
    const past = validatePayment(
      {
        cardName: "Ann Lee",
        cardNumber: "4242424242424242",
        expiry: "01/20",
        cvc: "123",
      },
      now
    );
    expect(past.expiry).toMatch(/past/i);
    expect(past.cardName).toBeUndefined();
    expect(past.cardNumber).toBeUndefined();

    const previousMonth = validatePayment(
      {
        cardName: "Ann Lee",
        cardNumber: "4242424242424242",
        expiry: "10/26",
        cvc: "123",
      },
      now
    );
    expect(previousMonth.expiry).toMatch(/past/i);

    const thisMonth = validatePayment(
      {
        cardName: "Ann Lee",
        cardNumber: "4242424242424242",
        expiry: "11/26",
        cvc: "123",
      },
      now
    );
    expect(thisMonth).toEqual({});
  });

  it("validatePayment still rejects month 00 and 13 as a format error", () => {
    const now = new Date(2026, 10, 4);
    for (const expiry of ["00/28", "13/28"]) {
      const errors = validatePayment(
        { cardName: "Ann Lee", cardNumber: "4242424242424242", expiry, cvc: "123" },
        now
      );
      expect(errors.expiry).toMatch(/mm\/yy/i);
    }
  });

  it("validatePayment trims a security code the way the card number tolerates spaces", () => {
    const now = new Date(2026, 11, 3);
    const base = {
      cardName: "Ann",
      cardNumber: "4242 4242 4242 4242",
      expiry: "12/30",
    };
    expect(validatePayment({ ...base, cvc: " 123 " }, now)).toEqual({});
    expect(validatePayment({ ...base, cvc: " 1234 " }, now)).toEqual({});
    for (const cvc of [" 12 ", "12 3", "   "]) {
      expect(validatePayment({ ...base, cvc }, now).cvc).toMatch(/3 or 4-digit security code/i);
    }
  });

  it("validatePayment trims surrounding whitespace on the expiry", () => {
    const now = new Date(2026, 11, 3);
    const errors = validatePayment(
      {
        cardName: "Ann",
        cardNumber: "4242 4242 4242 4242",
        expiry: " 12/30 ",
        cvc: "123",
      },
      now
    );
    expect(errors.expiry).toBeUndefined();
    expect(errors).toEqual({});
  });
});

/* ── Rendering ───────────────────────────────── */

describe("CheckoutExamplePage — rendering", () => {
  it("renders the showcase header with page name and description", () => {
    render(<CheckoutExamplePage />);
    expect(screen.getByRole("heading", { level: 1, name: "Checkout" })).toBeInTheDocument();
  });

  it("card titles are h2, directly under the page h1 (axe heading-order, #7188)", () => {
    render(<CheckoutExamplePage />);
    expect(screen.getByRole("heading", { level: 2, name: "Order summary" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Payment details" })).toBeInTheDocument();
  });

  it("renders the order summary with every line item, subtotal, tax, and total", () => {
    render(<CheckoutExamplePage />);
    for (const item of ORDER_LINE_ITEMS) {
      expect(screen.getByText(new RegExp(item.label))).toBeInTheDocument();
    }
    expect(screen.getByText(formatMoney(subtotalCents(ORDER_LINE_ITEMS)))).toBeInTheDocument();
    expect(screen.getByText(formatMoney(taxCents(ORDER_LINE_ITEMS)))).toBeInTheDocument();
    expect(screen.getAllByText(formatMoney(totalCents(ORDER_LINE_ITEMS))).length).toBeGreaterThan(
      0
    );
  });

  it("renders labelled card number, expiry, CVC, and name fields", () => {
    render(<CheckoutExamplePage />);
    expect(screen.getByLabelText("Name on card")).toBeInTheDocument();
    expect(screen.getByLabelText("Card number")).toBeInTheDocument();
    expect(screen.getByLabelText("Expiry (MM/YY)")).toBeInTheDocument();
    expect(screen.getByLabelText("Security code")).toBeInTheDocument();
  });
});

/* ── Validation ──────────────────────────────── */

describe("CheckoutExamplePage — validation", () => {
  it("rejects a past expiry and does not charge the card", () => {
    render(<CheckoutExamplePage />);
    setField("Name on card", "Ann Lee");
    setField("Card number", "4242424242424242");
    setField("Expiry (MM/YY)", "01/20");
    setField("Security code", "123");
    submit();

    const expiry = screen.getByLabelText("Expiry (MM/YY)");
    expect(expiry).toHaveAttribute("aria-invalid", "true");
    expect(expiry).toHaveFocus();
    expect(screen.getByLabelText("Name on card")).not.toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(/expiry date is in the past/i)).toBeInTheDocument();
    expect(screen.queryByText(/you.re all set/i)).not.toBeInTheDocument();
  });

  it("blocks an empty submit and surfaces field-associated error messages", () => {
    render(<CheckoutExamplePage />);
    submit();

    const cardNumberInput = screen.getByLabelText("Card number");
    expect(cardNumberInput).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(/name on card is required/i)).toBeInTheDocument();
    expect(screen.getByText(/16-digit card number/i)).toBeInTheDocument();
    expect(screen.getByText(/expiry as mm\/yy/i)).toBeInTheDocument();
    expect(screen.getByText(/3 or 4-digit security code/i)).toBeInTheDocument();
    // Never reaches a pending/success state on invalid input.
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("moves focus to Name on card when Pay is activated with every field empty", () => {
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    render(<CheckoutExamplePage />);
    const pay = screen.getByRole("button", { name: /^pay /i });
    pay.focus();
    focus.mockClear();
    fireEvent.click(pay);

    const name = screen.getByLabelText("Name on card");
    expect(name).toHaveFocus();
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Card number")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Expiry (MM/YY)")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Security code")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(/name on card is required/i)).toBeInTheDocument();
    expect(screen.getByText(/16-digit card number/i)).toBeInTheDocument();
    expect(screen.getByText(/expiry as mm\/yy/i)).toBeInTheDocument();
    expect(screen.getByText(/3 or 4-digit security code/i)).toBeInTheDocument();
    expect(pay).not.toHaveFocus();
    // Default focus scrolls the field into view. preventScroll would leave
    // the first error above the fold on a narrow viewport.
    expect(focus).toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalledWith({ preventScroll: true });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    focus.mockRestore();
  });

  it("moves focus to the card number when that is the first invalid field", () => {
    render(<CheckoutExamplePage />);
    setField("Name on card", "Ada Lovelace");
    const pay = screen.getByRole("button", { name: /^pay /i });
    pay.focus();
    fireEvent.click(pay);

    const cardNumber = screen.getByLabelText("Card number");
    expect(cardNumber).toHaveFocus();
    expect(cardNumber).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Name on card")).not.toHaveAttribute("aria-invalid", "true");
    expect(pay).not.toHaveFocus();
  });

  it("returns focus to the first invalid field when the same invalid Pay is repeated", () => {
    render(<CheckoutExamplePage />);
    const pay = screen.getByRole("button", { name: /^pay /i });
    pay.focus();
    fireEvent.click(pay);
    expect(screen.getByLabelText("Name on card")).toHaveFocus();

    pay.focus();
    fireEvent.click(pay);

    expect(screen.getByLabelText("Name on card")).toHaveFocus();
    expect(pay).not.toHaveFocus();
    expect(screen.getByText(/name on card is required/i)).toBeInTheDocument();
  });

  it("accepts a security code and expiry padded with spaces", () => {
    vi.useFakeTimers();
    render(<CheckoutExamplePage />);
    setField("Name on card", "Ann");
    setField("Card number", "4242 4242 4242 4242");
    setField("Expiry (MM/YY)", " 12/30 ");
    setField("Security code", " 123 ");
    submit();

    expect(screen.queryByText(/3 or 4-digit security code/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/expiry as mm\/yy/i)).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(SIMULATED_SUBMIT_DELAY_MS);
    });
    expect(screen.getByRole("heading", { name: /you.re all set/i })).toBeInTheDocument();
  });
});

/* ── Submit flow ─────────────────────────────── */

describe("CheckoutExamplePage — submit flow", () => {
  it("transitions through pending to the success state on a valid submit", () => {
    vi.useFakeTimers();
    render(<CheckoutExamplePage />);
    fillValidPayment();
    const button = submit();

    expect(button).toHaveAttribute("aria-busy", "true");

    act(() => {
      vi.advanceTimersByTime(SIMULATED_SUBMIT_DELAY_MS);
    });
    expect(screen.getByText(/you.re all set/i)).toBeInTheDocument();
  });

  it("reaches the error state when the demo decline card is used", () => {
    vi.useFakeTimers();
    render(<CheckoutExamplePage />);
    fillValidPayment(DECLINE_CARD_NUMBER);
    submit();

    act(() => {
      vi.advanceTimersByTime(SIMULATED_SUBMIT_DELAY_MS);
    });
    const alert = screen.getByRole("alert");
    expect(within(alert).getByText(/payment declined/i)).toBeInTheDocument();
  });
});

/* ── Result focus ────────────────────────────── */

describe("CheckoutExamplePage — result focus", () => {
  it("does not steal focus on first render", () => {
    render(<CheckoutExamplePage />);
    expect(document.body).toHaveFocus();
  });

  it("moves focus to the success heading when payment is received", () => {
    vi.useFakeTimers();
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    render(<CheckoutExamplePage />);
    fillValidPayment();
    const pay = screen.getByRole("button", { name: /^pay /i });
    pay.focus();
    fireEvent.click(pay);

    act(() => {
      vi.advanceTimersByTime(SIMULATED_SUBMIT_DELAY_MS);
    });
    const heading = screen.getByRole("heading", { name: /you.re all set/i });
    expect(heading).toHaveFocus();
    expect(heading).toHaveAttribute("tabindex", "-1");
    expect(document.body).not.toHaveFocus();
    expect(screen.queryByRole("button", { name: /^pay /i })).not.toBeInTheDocument();
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    focus.mockRestore();
  });

  it("moves focus to the decline panel when the decline card is used", () => {
    vi.useFakeTimers();
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    render(<CheckoutExamplePage />);
    fillValidPayment(DECLINE_CARD_NUMBER);
    const pay = screen.getByRole("button", { name: /^pay /i });
    pay.focus();
    fireEvent.click(pay);

    act(() => {
      vi.advanceTimersByTime(SIMULATED_SUBMIT_DELAY_MS);
    });
    const alert = screen.getByRole("alert");
    expect(within(alert).getByText(/payment declined/i)).toBeInTheDocument();
    expect(alert.parentElement).toHaveFocus();
    expect(alert.parentElement).toHaveAttribute("tabindex", "-1");
    expect(document.body).not.toHaveFocus();
    expect(pay).not.toHaveFocus();
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    focus.mockRestore();
  });
});
