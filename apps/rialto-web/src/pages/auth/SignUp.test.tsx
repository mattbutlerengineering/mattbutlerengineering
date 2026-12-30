import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ChangeEvent, FocusEvent, ReactNode } from "react";
import { MemoryRouter, Routes, Route } from "react-router";
import { SignUp, SIGN_UP_PHASES } from "./SignUp";

const toastSpy = vi.hoisted(() => vi.fn());
const deviceContextRef = vi.hoisted(() => ({ reducedMotion: false }));

// Behavioral mock of @mattbutlerengineering/rialto (house pattern) — Input
// round-trips value/onChange/onBlur keyed by label, Meter exposes its value,
// max, and fill variant through ARIA + data attributes.
vi.mock("@mattbutlerengineering/rialto", () => {
  const Input = ({
    label,
    value,
    onChange,
    onBlur,
    error,
    hint,
    type,
    endIcon,
    disabled,
  }: {
    label?: string;
    value?: string;
    onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
    onBlur?: (event: FocusEvent<HTMLInputElement>) => void;
    error?: boolean;
    hint?: string;
    type?: string;
    endIcon?: ReactNode;
    disabled?: boolean;
  }) => (
    <label>
      {label}
      <input
        aria-label={label}
        type={type}
        value={value}
        onChange={onChange}
        onBlur={onBlur}
        aria-invalid={error || undefined}
        disabled={disabled}
      />
      {hint ? <span role="note">{hint}</span> : null}
      {endIcon}
    </label>
  );
  const Meter = ({
    value,
    max,
    variant,
    label,
  }: {
    value: number | null;
    max?: number;
    variant?: string;
    label?: string;
  }) => (
    <div
      role="meter"
      aria-label={label}
      aria-valuenow={value ?? undefined}
      aria-valuemax={max}
      data-variant={variant}
    />
  );
  const Button = ({
    children,
    onClick,
    disabled,
    type = "button",
    isLoading,
    loadingText,
  }: {
    children?: ReactNode;
    onClick?: () => void;
    disabled?: boolean;
    type?: "button" | "submit";
    isLoading?: boolean;
    loadingText?: string;
  }) => (
    <button type={type} onClick={onClick} disabled={disabled || isLoading}>
      {isLoading && loadingText ? loadingText : children}
    </button>
  );
  const Checkbox = ({
    label,
    checked,
    onCheckedChange,
    required,
    error,
    "aria-invalid": ariaInvalid,
    "aria-describedby": ariaDescribedBy,
  }: {
    label?: ReactNode;
    checked?: boolean;
    onCheckedChange?: (checked: boolean) => void;
    required?: boolean;
    error?: string;
    "aria-invalid"?: boolean;
    "aria-describedby"?: string;
  }) => (
    <label>
      {label}
      <input
        type="checkbox"
        checked={checked ?? false}
        required={required}
        aria-invalid={ariaInvalid ?? (error ? true : undefined)}
        aria-describedby={ariaDescribedBy}
        onChange={(e) => onCheckedChange?.(e.target.checked)}
      />
      {error ? <span>{error}</span> : null}
    </label>
  );
  const Divider = () => <hr />;
  const Text = ({
    children,
    className,
    id,
    role,
  }: {
    children?: ReactNode;
    className?: string;
    id?: string;
    role?: string;
  }) => (
    <p className={className} id={id} role={role}>
      {children}
    </p>
  );
  const Handshake = ({
    "aria-label": ariaLabel,
    state,
  }: {
    "aria-label": string;
    state?: string;
  }) => <div role="img" aria-label={ariaLabel} data-state={state} />;
  const useToast = () => ({ toast: toastSpy });
  const useDeviceContext = () => deviceContextRef;
  return { Input, Meter, Button, Checkbox, Divider, Text, Handshake, useToast, useDeviceContext };
});

function renderSignUp() {
  return render(
    <MemoryRouter>
      <SignUp />
    </MemoryRouter>
  );
}

/** Renders SignUp behind a real route so a `navigate()` call is observable
 *  as the dashboard route's marker mounting. */
function renderSignUpWithRoutes() {
  return render(
    <MemoryRouter initialEntries={["/demos/signup"]}>
      <Routes>
        <Route path="/demos/signup" element={<SignUp />} />
        <Route path="/demos/dashboard" element={<div data-testid="dashboard-page" />} />
      </Routes>
    </MemoryRouter>
  );
}

function setField(label: string | RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function agreeToTerms() {
  fireEvent.click(screen.getByRole("checkbox"));
}

function requirementRow(text: RegExp) {
  const row = screen.getByText(text).closest("li");
  expect(row, `expected a checklist row matching ${text}`).toBeTruthy();
  return row!;
}

beforeEach(() => {
  vi.useFakeTimers();
  toastSpy.mockClear();
  deviceContextRef.reducedMotion = false;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("SignUp — enforcement and links", () => {
  it("blocks submit when the password fails the displayed requirements", async () => {
    renderSignUpWithRoutes();
    setField("Full name", "Ada Lovelace");
    setField("Email address", "ada@example.com");
    setField("Password", "a");
    setField("Confirm password", "a");
    agreeToTerms();

    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });

    expect(screen.getByLabelText("Password")).toHaveAttribute("aria-invalid", "true");
    expect(toastSpy).not.toHaveBeenCalled();
    expect(screen.queryByTestId("dashboard-page")).not.toBeInTheDocument();
  });

  it("links the Privacy Policy to /privacy", () => {
    renderSignUp();
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute(
      "href",
      "/privacy"
    );
  });

  it.each(["Google", "GitHub"])("the %s button surfaces a demo note", (name) => {
    renderSignUp();
    fireEvent.click(screen.getByRole("button", { name }));
    expect(toastSpy).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringMatching(/demo/i) })
    );
  });
});

describe("SignUp — password strength", () => {
  it("shows no strength meter until the user starts typing a password", () => {
    renderSignUp();
    expect(screen.queryByRole("meter")).not.toBeInTheDocument();
  });

  it("reflects a weak password as an error-variant meter", () => {
    renderSignUp();
    setField("Password", "abc1"); // gitleaks:allow — synthetic demo password fixture

    const meter = screen.getByRole("meter");
    expect(meter).toHaveAttribute("aria-valuenow", "1");
    expect(meter).toHaveAttribute("aria-valuemax", "4");
    expect(meter).toHaveAttribute("data-variant", "error");
    expect(screen.getByText("Weak")).toBeInTheDocument();
  });

  it("reflects a fully satisfying long password as a success-variant meter", () => {
    renderSignUp();
    setField("Password", "Abcdefghijklmno1"); // gitleaks:allow — synthetic demo password fixture

    const meter = screen.getByRole("meter");
    expect(meter).toHaveAttribute("aria-valuenow", "4");
    expect(meter).toHaveAttribute("data-variant", "success");
    expect(screen.getByText("Very strong")).toBeInTheDocument();
  });

  it("ticks each requirement line as it becomes satisfied", () => {
    renderSignUp();
    setField("Password", "Abcdef1"); // gitleaks:allow — synthetic demo password fixture

    expect(requirementRow(/at least 12 characters/i)).toHaveAttribute("data-satisfied", "false");
    expect(requirementRow(/upper and lower case/i)).toHaveAttribute("data-satisfied", "true");
    expect(requirementRow(/number or symbol/i)).toHaveAttribute("data-satisfied", "true");

    setField("Password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture
    expect(requirementRow(/at least 12 characters/i)).toHaveAttribute("data-satisfied", "true");
  });

  it("wires the strength label and each requirement mark to the checklist classes", () => {
    // Layout (one line per requirement, xs score word) is asserted in
    // e2e/password-strength.spec.ts. jsdom does not apply the stylesheet,
    // and a CSS-module class name is not proof the rule won.
    renderSignUp();
    setField("Password", "abc");

    const label = screen.getByText("Too weak");
    expect(label).toHaveClass("strengthLabel");
    expect(label.closest("[data-variant]")).toHaveAttribute("data-variant", "error");

    const list = label.closest("form")?.querySelector("ul");
    expect(list).toHaveClass("checklist");

    const unmet = requirementRow(/at least 12 characters/i);
    expect(unmet).toHaveClass("checklistItem");
    expect(unmet.querySelector(":scope > svg")).not.toBeNull();

    setField("Password", "Abcdef1"); // gitleaks:allow — synthetic demo password fixture
    const met = requirementRow(/upper and lower case/i);
    expect(met).toHaveClass("checklistItemMet");
    expect(met.querySelector(":scope > svg")).not.toBeNull();
    expect(screen.getByText("Fair").closest("[data-variant]")).toHaveAttribute(
      "data-variant",
      "default"
    );
  });
});

describe("SignUp — confirm password", () => {
  it("surfaces a mismatch on blur, not on every keystroke", () => {
    renderSignUp();
    setField("Password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture
    setField("Confirm password", "Abc");

    expect(screen.queryByText(/match/i)).not.toBeInTheDocument();

    fireEvent.blur(screen.getByLabelText("Confirm password"));
    expect(screen.getByText(/match/i)).toBeInTheDocument();
  });

  it("clears the mismatch once the confirmation matches", () => {
    renderSignUp();
    setField("Password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture
    setField("Confirm password", "Abc");
    fireEvent.blur(screen.getByLabelText("Confirm password"));

    setField("Confirm password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture
    expect(screen.queryByText(/match/i)).not.toBeInTheDocument();
  });
});

describe("SignUp — email validation", () => {
  it("flags a malformed email on blur", () => {
    renderSignUp();
    const email = screen.getByLabelText("Email address");
    fireEvent.change(email, { target: { value: "nope" } });
    fireEvent.blur(email);
    expect(screen.getByText(/valid email/i)).toBeInTheDocument();
  });

  it("rejects an email whose local part contains angle brackets and does not create the account", async () => {
    renderSignUp();
    setField("Full name", "Ada Lovelace");
    setField("Email address", "<b>x</b>@example.com");
    setField("Password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture
    setField("Confirm password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture
    agreeToTerms();

    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    expect(screen.getByText(/enter a valid email address/i)).toBeInTheDocument();
    expect(screen.queryByText(/creating your account/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /creating account/i })).not.toBeInTheDocument();
    expect(toastSpy).not.toHaveBeenCalled();
  });
});

describe("SignUp — submit", () => {
  it("creates the account and fires the success toast with valid inputs", async () => {
    renderSignUp();
    setField("Full name", "Ada Lovelace");
    setField("Email address", "ada@example.com");
    setField("Password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture
    setField("Confirm password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture
    agreeToTerms();

    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ variant: "success" }));
  });

  it("blocks submission when the terms checkbox is not agreed to", async () => {
    renderSignUp();
    setField("Full name", "Ada Lovelace");
    setField("Email address", "ada@example.com");
    setField("Password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture
    setField("Confirm password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture

    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    expect(toastSpy).not.toHaveBeenCalled();
    const error = screen.getByRole("alert");
    expect(error).toHaveTextContent(/agree first/i);
    const terms = screen.getByRole("checkbox");
    expect(terms).toHaveAttribute("aria-invalid", "true");
    expect(terms.getAttribute("aria-describedby")).toBe(error.id);
  });

  it("blocks submission while the confirmation does not match", async () => {
    renderSignUp();
    setField("Full name", "Ada Lovelace");
    setField("Email address", "ada@example.com");
    setField("Password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture
    setField("Confirm password", "different");

    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    expect(toastSpy).not.toHaveBeenCalled();
    expect(screen.getByText(/match/i)).toBeInTheDocument();
  });
});

describe("SignUp — empty submit validation", () => {
  it("flags every required field on a fully empty submit", () => {
    renderSignUp();
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));

    expect(screen.getByLabelText("Full name")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Email address")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Password")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Confirm password")).toHaveAttribute("aria-invalid", "true");
    const termsError = screen.getByRole("alert");
    expect(termsError).toHaveTextContent(/agree first/i);
    const terms = screen.getByRole("checkbox");
    expect(terms).toHaveAttribute("aria-invalid", "true");
    expect(terms.getAttribute("aria-describedby")).toBe(termsError.id);
  });

  it("shows the email error message exactly once", () => {
    renderSignUp();
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));

    expect(screen.getAllByText(/valid email/i)).toHaveLength(1);
  });

  it("flags only the still-missing fields when email is filled but the rest is empty", () => {
    renderSignUp();
    setField("Email address", "ada@example.com");
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));

    expect(screen.getByLabelText("Email address")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByLabelText("Full name")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Password")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Confirm password")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent(/agree first/i);
  });
});

describe("SignUp — Handshake phase", () => {
  it("rests idle with an empty status line on load", () => {
    renderSignUp();

    const handshake = screen.getByRole("img", { name: "Sign-up exchange at rest" });
    expect(handshake).toHaveAttribute("data-state", "idle");
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("negotiates with disabled inputs while the account is being created", async () => {
    renderSignUp();
    setField("Full name", "Ada Lovelace");
    setField("Email address", "ada@example.com");
    setField("Password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture
    setField("Confirm password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture
    agreeToTerms();

    fireEvent.click(screen.getByRole("button", { name: /create account/i }));

    expect(
      screen.getByRole("img", { name: "Creating your account with Identity" })
    ).toHaveAttribute("data-state", "negotiating");
    expect(screen.getByRole("status")).toHaveTextContent("Creating your account");
    expect(screen.getByLabelText("Email address")).toBeDisabled();
  });

  it("settles with 'Account created' once the exchange completes", async () => {
    renderSignUp();
    setField("Full name", "Ada Lovelace");
    setField("Email address", "ada@example.com");
    setField("Password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture
    setField("Confirm password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture
    agreeToTerms();

    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    expect(
      screen.getByRole("img", { name: "Account created — your browser and Identity agree" })
    ).toHaveAttribute("data-state", "settled");
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Account created");
    expect(status.textContent).not.toBe("Account created — your browser and Identity agree");
    expect(toastSpy).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Account created successfully", variant: "success" })
    );
  });

  it("leaves the Handshake idle when a mismatched confirmation blocks submission", async () => {
    renderSignUp();
    setField("Full name", "Ada Lovelace");
    setField("Email address", "ada@example.com");
    setField("Password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture
    setField("Confirm password", "different");

    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    expect(screen.getByRole("img", { name: "Sign-up exchange at rest" })).toHaveAttribute(
      "data-state",
      "idle"
    );
    expect(toastSpy).not.toHaveBeenCalled();
  });

  it("leaves the Handshake idle when a malformed email blocks submission", async () => {
    renderSignUp();
    setField("Full name", "Ada Lovelace");
    setField("Email address", "nope");
    setField("Password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture
    setField("Confirm password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture

    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    expect(screen.getByRole("img", { name: "Sign-up exchange at rest" })).toHaveAttribute(
      "data-state",
      "idle"
    );
    expect(toastSpy).not.toHaveBeenCalled();
  });
});

describe.each(Object.entries(SIGN_UP_PHASES).filter(([, phase]) => phase.status !== ""))(
  "SIGN_UP_PHASES.%s",
  (_phaseName, phase) => {
    it("gives the image label a distinct sentence from the status line", () => {
      expect(phase.ariaLabel).not.toBe(phase.status);
    });
  }
);

describe("SignUp — success handoff", () => {
  function fillValidForm() {
    setField("Full name", "Ada Lovelace");
    setField("Email address", "ada@example.com");
    setField("Password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture
    setField("Confirm password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture
    agreeToTerms();
  }

  it("keeps 'Create account' disabled through the handoff beat instead of re-enabling it, then hands off to the dashboard", async () => {
    renderSignUpWithRoutes();
    fillValidForm();

    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500); // account-creation network delay
    });

    expect(screen.getByRole("img")).toHaveAttribute("data-state", "settled");
    expect(screen.getByRole("button", { name: /create account/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Google" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "GitHub" })).toBeDisabled();
    expect(screen.queryByTestId("dashboard-page")).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1400); // post-toast handoff beat
    });

    expect(screen.getByTestId("dashboard-page")).toBeInTheDocument();
  });

  it("shortens the handoff beat under reduced motion", async () => {
    deviceContextRef.reducedMotion = true;
    renderSignUpWithRoutes();
    fillValidForm();

    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500); // account-creation network delay
      await vi.advanceTimersByTimeAsync(500); // well under the full 1400ms standard beat
    });

    expect(screen.getByTestId("dashboard-page")).toBeInTheDocument();
  });
});

describe("SignUp — invalid submit focus", () => {
  function submitButton() {
    return screen.getByRole("button", { name: /create account/i });
  }

  it("does not steal focus on first mount", () => {
    renderSignUp();
    expect(document.body).toHaveFocus();
  });

  it("moves focus to the first invalid field when Create account is activated empty", () => {
    renderSignUp();
    const submit = submitButton();
    submit.focus();
    fireEvent.click(submit);

    const name = screen.getByLabelText("Full name");
    expect(name).toHaveFocus();
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Email address")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent(/agree first/i);
  });

  it("moves focus to the terms checkbox when that is the only invalid control", () => {
    renderSignUp();
    setField("Full name", "Ada Lovelace");
    setField("Email address", "ada@example.com");
    setField("Password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture
    setField("Confirm password", "Abcdefghijk1"); // gitleaks:allow — synthetic demo password fixture

    const submit = submitButton();
    submit.focus();
    fireEvent.click(submit);

    expect(screen.getByRole("checkbox")).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent(/agree first/i);
    expect(screen.getByLabelText("Full name")).not.toHaveAttribute("aria-invalid");
  });

  it("does not pull focus back when blur validation flags the email", () => {
    renderSignUp();
    const email = screen.getByLabelText("Email address");
    const name = screen.getByLabelText("Full name");
    fireEvent.change(email, { target: { value: "notanemail" } });
    name.focus();
    fireEvent.blur(email);

    expect(name).toHaveFocus();
    expect(screen.getByText(/valid email/i)).toBeInTheDocument();
  });

  it("submits an empty form with Enter from the focused Create account button", async () => {
    vi.useRealTimers();
    const user = userEvent.setup({ delay: null });
    renderSignUp();
    submitButton().focus();
    await user.keyboard("{Enter}");

    expect(screen.getByLabelText("Full name")).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent(/agree first/i);
  });
});
