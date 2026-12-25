import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { forwardRef } from "react";
import type { ChangeEvent, FocusEvent, ReactNode } from "react";
import { MemoryRouter, Routes, Route } from "react-router";
import { SignIn, SIGN_IN_PHASES } from "./SignIn";
import { MFA_CODE_LENGTH, MFA_REJECT_CODE } from "./auth-validation";

const toastSpy = vi.hoisted(() => vi.fn());
const deviceContextRef = vi.hoisted(() => ({ reducedMotion: false }));

// ---------------------------------------------------------------------------
// Behavioral mock of @mattbutlerengineering/rialto (house pattern — the real
// package resolves to an unbuilt dist in worktrees). Stubs preserve the
// semantics the assertions rely on: Input round-trips value/onChange/onBlur
// keyed by label and renders hint as a queryable note; PinInput exposes a
// single labelled input that fires onComplete when full; Steps marks the
// current step with aria-current.
// ---------------------------------------------------------------------------
vi.mock("@mattbutlerengineering/rialto", () => {
  const Input = ({
    label,
    value,
    onChange,
    onBlur,
    error,
    hint,
    type,
    disabled,
    endIcon,
  }: {
    label?: string;
    value?: string;
    onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
    onBlur?: (event: FocusEvent<HTMLInputElement>) => void;
    error?: boolean;
    hint?: string;
    type?: string;
    disabled?: boolean;
    endIcon?: ReactNode;
  }) => (
    <label>
      {label}
      <input
        aria-label={label}
        type={type}
        value={value}
        onChange={onChange}
        onBlur={onBlur}
        disabled={disabled}
        aria-invalid={error || undefined}
      />
      {hint ? <span role="note">{hint}</span> : null}
      {endIcon}
    </label>
  );
  // Real PinInput renders one cell per character (aria-label "Digit N of
  // length") and forwards its ref to the wrapping element — both matter for
  // the clear-and-refocus behavior under test, so the stub mirrors them
  // alongside the combined field the rest of the suite drives edits through.
  const PinInput = forwardRef<
    HTMLDivElement,
    {
      label?: string;
      value?: string;
      onChange?: (value: string) => void;
      onComplete?: (value: string) => void;
      error?: boolean;
      hint?: string;
      length?: number;
      disabled?: boolean;
    }
  >(function PinInput(
    { label, value = "", onChange, onComplete, error, hint, length = 4, disabled },
    ref
  ) {
    const chars = Array.from({ length }, (_, i) => value[i] ?? "");
    return (
      <div ref={ref}>
        <label>
          {label}
          <input
            aria-label={label}
            value={value}
            aria-invalid={error || undefined}
            disabled={disabled}
            onChange={(event) => {
              const next = event.target.value;
              onChange?.(next);
              if (next.length === length) onComplete?.(next);
            }}
          />
        </label>
        {chars.map((ch, i) => (
          <input
            key={i}
            aria-label={`Digit ${i + 1} of ${length}`}
            value={ch}
            readOnly
            disabled={disabled}
          />
        ))}
        {hint ? <span role="note">{hint}</span> : null}
      </div>
    );
  });
  const Steps = ({ steps, currentStep }: { steps: { label: string }[]; currentStep: number }) => (
    <ol data-testid="steps">
      {steps.map((step, index) => (
        <li key={step.label} aria-current={index === currentStep ? "step" : undefined}>
          {step.label}
        </li>
      ))}
    </ol>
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
  const Checkbox = ({ label }: { label?: ReactNode }) => (
    <label>
      {label}
      <input type="checkbox" />
    </label>
  );
  const Divider = () => <hr />;
  const Text = ({ children }: { children?: ReactNode }) => <p>{children}</p>;
  const Handshake = ({
    "aria-label": ariaLabel,
    state,
  }: {
    "aria-label"?: string;
    state?: string;
  }) => <div role="img" aria-label={ariaLabel} data-state={state} />;
  const useToast = () => ({ toast: toastSpy });
  const useMotionPreset = () => ({
    precision: { duration: 0 },
    spring: { duration: 0 },
    springGentle: { duration: 0 },
    tilt: { stiffness: 500, damping: 22, mass: 0.35 },
  });
  const useDeviceContext = () => deviceContextRef;
  return {
    Input,
    PinInput,
    Steps,
    Button,
    Checkbox,
    Divider,
    Text,
    Handshake,
    useToast,
    useMotionPreset,
    useDeviceContext,
  };
});

function renderSignIn() {
  return render(
    <MemoryRouter>
      <SignIn />
    </MemoryRouter>
  );
}

/** Renders SignIn behind a real route so a `navigate()` call is observable
 *  as the dashboard route's marker mounting. */
function renderSignInWithRoutes() {
  return render(
    <MemoryRouter initialEntries={["/demos/login"]}>
      <Routes>
        <Route path="/demos/login" element={<SignIn />} />
        <Route path="/demos/dashboard" element={<div data-testid="dashboard-page" />} />
      </Routes>
    </MemoryRouter>
  );
}

function fillCredentials(email = "ada@example.com", password = "correct horse battery") {
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: email } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: password } });
}

async function submitCredentials() {
  fireEvent.click(screen.getByRole("button", { name: /^sign in$/i }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
  });
}

function codeInput() {
  return screen.getByLabelText(/authenticator/i);
}

beforeEach(() => {
  vi.useFakeTimers();
  toastSpy.mockClear();
  deviceContextRef.reducedMotion = false;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("SignIn — credentials step", () => {
  it("renders the credentials step with the step indicator on step one", () => {
    renderSignIn();
    expect(screen.getByLabelText("Email address")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toBeInTheDocument();

    const current = screen.getByTestId("steps").querySelector("[aria-current='step']");
    expect(current).toHaveTextContent("Credentials");
  });

  it("shows the sign-in exchange at rest on load, with an empty status line", () => {
    renderSignIn();
    const handshake = screen.getByRole("img", { name: "Sign-in exchange at rest" });
    expect(handshake).toHaveAttribute("data-state", "idle");
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("flags a malformed email on blur and clears the flag once corrected", () => {
    renderSignIn();
    const email = screen.getByLabelText("Email address");

    fireEvent.change(email, { target: { value: "not-an-email" } });
    fireEvent.blur(email);
    expect(screen.getByText(/valid email/i)).toBeInTheDocument();

    fireEvent.change(email, { target: { value: "ada@example.com" } });
    fireEvent.blur(email);
    expect(screen.queryByText(/valid email/i)).not.toBeInTheDocument();
  });

  it("submitting an invalid email shows the error state instead of advancing", async () => {
    renderSignIn();
    fillCredentials("not-an-email");
    await submitCredentials();

    expect(screen.getByText(/valid email/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/authenticator/i)).not.toBeInTheDocument();
  });

  it("submitting an email with angle brackets shows the error and does not advance", async () => {
    renderSignIn();
    fillCredentials("<b>x</b>@example.com");
    await submitCredentials();

    expect(screen.getByText(/enter a valid email address/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/authenticator/i)).not.toBeInTheDocument();
  });

  it("flags every required field on a fully empty submit", () => {
    renderSignIn();
    fireEvent.click(screen.getByRole("button", { name: /^sign in$/i }));

    expect(screen.getByLabelText("Email address")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Password")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(/valid email/i)).toBeInTheDocument();
    expect(screen.getByText(/enter your password/i)).toBeInTheDocument();
  });

  it("shows the email error message exactly once", () => {
    renderSignIn();
    fireEvent.click(screen.getByRole("button", { name: /^sign in$/i }));

    expect(screen.getAllByText(/valid email/i)).toHaveLength(1);
  });

  it("flags only the still-missing field when email is filled but password is not", () => {
    renderSignIn();
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "ada@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^sign in$/i }));

    expect(screen.getByLabelText("Email address")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByLabelText("Password")).toHaveAttribute("aria-invalid", "true");
  });

  it("rejects a password made only of spaces the same way as an empty password", () => {
    renderSignIn();
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "test@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: /^sign in$/i }));

    expect(screen.getByLabelText("Password")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(/enter your password/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Email address")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByRole("status")).not.toHaveTextContent("Sending your credentials");
    expect(screen.getByRole("button", { name: /^sign in$/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /signing in/i })).not.toBeInTheDocument();
  });

  it("clears the whitespace-password error once the password is no longer blank", () => {
    renderSignIn();
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "test@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: /^sign in$/i }));
    expect(screen.getByText(/enter your password/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "   a" } });
    expect(screen.queryByText(/enter your password/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Password")).not.toHaveAttribute("aria-invalid");
  });

  it("accepts a password that contains spaces when it is not only spaces", async () => {
    renderSignIn();
    fillCredentials("test@example.com", " a ");
    fireEvent.click(screen.getByRole("button", { name: /^sign in$/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(screen.queryByText(/enter your password/i)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Sending your credentials");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
  });

  it("offers a passkey affordance above the social sign-in row", () => {
    renderSignIn();
    const passkey = screen.getByRole("button", { name: /use a passkey instead/i });
    const google = screen.getByRole("button", { name: "Google" });

    expect(passkey.compareDocumentPosition(google) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("signing in with a passkey goes through the verified path and lands on the dashboard", async () => {
    renderSignInWithRoutes();
    fireEvent.click(screen.getByRole("button", { name: /use a passkey instead/i }));
    expect(screen.queryByTestId("dashboard-page")).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });

    expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ variant: "success" }));
    expect(screen.getByTestId("dashboard-page")).toBeInTheDocument();
  });

  it("ignores a second passkey click during the verified window", async () => {
    renderSignInWithRoutes();
    fireEvent.click(screen.getByRole("button", { name: /use a passkey instead/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000); // network done, now settling as verified
    });
    fireEvent.click(screen.getByRole("button", { name: /use a passkey instead/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });

    const successToasts = toastSpy.mock.calls.filter(([arg]) => arg.variant === "success");
    expect(successToasts).toHaveLength(1);
    expect(screen.getByTestId("dashboard-page")).toBeInTheDocument();
  });

  it.each(["Google", "GitHub"])(
    "the %s button surfaces a demo note instead of doing nothing",
    (name) => {
      renderSignIn();
      fireEvent.click(screen.getByRole("button", { name }));
      expect(toastSpy).toHaveBeenCalledWith(
        expect.objectContaining({ title: expect.stringMatching(/demo/i) })
      );
    }
  );

  it("cross-links the session-expired demo from the footer", () => {
    renderSignIn();
    const link = screen.getByRole("link", { name: /session expired/i });
    expect(link).toHaveAttribute("href", "/demos/session-expired");
  });

  it("doesn't navigate on 'Forgot password?' and surfaces a demo note instead", () => {
    renderSignIn();
    fireEvent.click(screen.getByRole("link", { name: /forgot password/i }));

    expect(toastSpy).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringMatching(/demo/i) })
    );
  });
});

describe("SignIn — verification step", () => {
  it("advances to the authenticator step after valid credentials submit", async () => {
    renderSignIn();
    fillCredentials();
    await submitCredentials();

    expect(codeInput()).toBeInTheDocument();
    const current = screen.getByTestId("steps").querySelector("[aria-current='step']");
    expect(current).toHaveTextContent("Verification");
    expect(screen.getByRole("img")).toHaveAttribute("data-state", "idle");
  });

  it("negotiates while credentials are submitting, before the network delay elapses", async () => {
    renderSignIn();
    fillCredentials();
    fireEvent.click(screen.getByRole("button", { name: /^sign in$/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(screen.getByRole("img")).toHaveAttribute("data-state", "negotiating");
    expect(screen.getByRole("status")).toHaveTextContent("Sending your credentials");
    expect(screen.getByLabelText("Email address")).toBeDisabled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
  });

  it("negotiates while a code is verifying, before the network delay elapses", async () => {
    renderSignIn();
    fillCredentials();
    await submitCredentials();

    fireEvent.change(codeInput(), { target: { value: "123456" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(screen.getByRole("img")).toHaveAttribute("data-state", "negotiating");
    expect(screen.getByRole("status")).toHaveTextContent("Checking your code");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
  });

  it("rejects the demo reject code with a mismatch message and no toast", async () => {
    renderSignIn();
    fillCredentials();
    await submitCredentials();

    fireEvent.change(codeInput(), { target: { value: MFA_REJECT_CODE } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(screen.getByRole("img")).toHaveAttribute("data-state", "failed");
    expect(screen.getByRole("status")).toHaveTextContent("The exchange didn't go through");
    expect(screen.getByText(/didn.t match/i)).toBeInTheDocument();
    expect(toastSpy).not.toHaveBeenCalled();

    fireEvent.change(codeInput(), { target: { value: "1" } });
    expect(screen.getByRole("img")).toHaveAttribute("data-state", "idle");
  });

  it("clears every cell and refocuses the first cell after a rejected code, keeping the alert", async () => {
    renderSignIn();
    fillCredentials();
    await submitCredentials();

    fireEvent.change(codeInput(), { target: { value: MFA_REJECT_CODE } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(screen.getByText(/didn.t match — try again/i)).toBeInTheDocument();
    for (let i = 1; i <= MFA_CODE_LENGTH; i++) {
      expect(screen.getByLabelText(`Digit ${i} of ${MFA_CODE_LENGTH}`)).toHaveValue("");
    }
    expect(screen.getByLabelText(`Digit 1 of ${MFA_CODE_LENGTH}`)).toHaveFocus();
  });

  it("still verifies and hands off on a correct code entered right after a rejection", async () => {
    renderSignInWithRoutes();
    fillCredentials();
    await submitCredentials();

    fireEvent.change(codeInput(), { target: { value: MFA_REJECT_CODE } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(screen.getByText(/didn.t match — try again/i)).toBeInTheDocument();

    fireEvent.change(codeInput(), { target: { value: "123456" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2400);
    });

    expect(screen.getByTestId("dashboard-page")).toBeInTheDocument();
  });

  it("accepts any other complete code and fires the success toast after settling", async () => {
    renderSignIn();
    fillCredentials();
    await submitCredentials();

    fireEvent.change(codeInput(), { target: { value: "123456" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });

    expect(screen.getByRole("img")).toHaveAttribute("data-state", "settled");
    expect(screen.getByRole("status")).toHaveTextContent("Verified");
    expect(toastSpy).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ variant: "success" }));
  });

  it("lets the user step back to credentials", async () => {
    renderSignIn();
    fillCredentials();
    await submitCredentials();

    fireEvent.click(screen.getByRole("button", { name: /different account/i }));
    expect(screen.getByLabelText("Email address")).toBeInTheDocument();
  });
});

describe("SignIn — success handoff", () => {
  it("keeps verification controls disabled through the settle beat, then hands off to the dashboard", async () => {
    renderSignInWithRoutes();
    fillCredentials();
    await submitCredentials();

    fireEvent.change(codeInput(), { target: { value: "123456" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900); // verifying network delay
    });

    expect(screen.getByRole("img")).toHaveAttribute("data-state", "settled");
    expect(codeInput()).toBeDisabled();
    expect(screen.getByRole("button", { name: /^verify code$/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /different account/i })).toBeDisabled();
    expect(screen.queryByTestId("dashboard-page")).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1400); // settle beat + post-toast handoff beat
    });

    expect(screen.getByTestId("dashboard-page")).toBeInTheDocument();
  });

  it("shortens the handoff beat under reduced motion", async () => {
    deviceContextRef.reducedMotion = true;
    renderSignInWithRoutes();
    fillCredentials();
    await submitCredentials();

    fireEvent.change(codeInput(), { target: { value: "123456" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900); // verifying network delay
      await vi.advanceTimersByTimeAsync(500); // well under the full 1400ms standard beat
    });

    expect(screen.getByTestId("dashboard-page")).toBeInTheDocument();
  });
});

describe("SignIn — invalid submit focus", () => {
  function submitButton() {
    return screen.getByRole("button", { name: /^sign in$/i });
  }

  it("does not steal focus on first mount", () => {
    renderSignIn();
    expect(document.body).toHaveFocus();
  });

  it("moves focus to the email field when an invalid email is submitted from the button", () => {
    renderSignIn();
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "notanemail" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });

    const submit = submitButton();
    submit.focus();
    fireEvent.click(submit);

    const email = screen.getByLabelText("Email address");
    expect(email).toHaveFocus();
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(/valid email/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/authenticator/i)).not.toBeInTheDocument();
  });

  it("moves focus to the password when that is the first invalid field", () => {
    renderSignIn();
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "ada@example.com" },
    });

    const submit = submitButton();
    submit.focus();
    fireEvent.click(submit);

    expect(screen.getByLabelText("Password")).toHaveFocus();
    expect(screen.getByLabelText("Password")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Email address")).not.toHaveAttribute("aria-invalid");
  });

  it("returns focus to the first invalid field when the same invalid submit is repeated", () => {
    renderSignIn();
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "notanemail" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });

    const submit = submitButton();
    act(() => {
      submit.focus();
    });
    fireEvent.click(submit);
    expect(screen.getByLabelText("Email address")).toHaveFocus();

    act(() => {
      submit.focus();
    });
    fireEvent.click(submit);
    expect(screen.getByLabelText("Email address")).toHaveFocus();
  });

  it("does not pull focus back when blur validation flags the email", () => {
    renderSignIn();
    const email = screen.getByLabelText("Email address");
    const password = screen.getByLabelText("Password");
    fireEvent.change(email, { target: { value: "notanemail" } });
    password.focus();
    fireEvent.blur(email);

    expect(password).toHaveFocus();
    expect(screen.getByText(/valid email/i)).toBeInTheDocument();
  });

  it("submits an invalid form with Enter from the focused Sign in button", async () => {
    vi.useRealTimers();
    const user = userEvent.setup({ delay: null });
    renderSignIn();
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "notanemail" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });

    submitButton().focus();
    await user.keyboard("{Enter}");

    expect(screen.getByLabelText("Email address")).toHaveFocus();
    expect(screen.getByText(/valid email/i)).toBeInTheDocument();
  });
});

describe.each(Object.entries(SIGN_IN_PHASES).filter(([, phase]) => phase.status !== ""))(
  "SIGN_IN_PHASES.%s",
  (_phaseName, phase) => {
    it("gives the image label a distinct sentence from the status line", () => {
      expect(phase.ariaLabel).not.toBe(phase.status);
    });
  }
);
