import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ChangeEvent, ReactNode, Ref } from "react";
import { MemoryRouter, Routes, Route } from "react-router";
import { TeamCreate } from "./TeamCreate";

// ---------------------------------------------------------------------------
// Behavioral mock of @mattbutlerengineering/rialto (house pattern — the real
// package resolves to an unbuilt dist in worktrees, see SignIn.test.tsx /
// DriverList.test.tsx). Input/NumberInput/Select round-trip value/onChange
// keyed by label; Steps marks the current step with aria-current; Button
// mirrors the real isLoading/loadingText contract so the success-beat label
// swap is observable the same way SignIn's submit button is.
// ---------------------------------------------------------------------------
const toastSpy = vi.hoisted(() => vi.fn());
const deviceContextRef = vi.hoisted(() => ({ reducedMotion: false }));

vi.mock("@mattbutlerengineering/rialto", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;

  const Input = ({
    label,
    value,
    onChange,
    required,
    error,
    hint,
  }: {
    label?: string;
    value?: string;
    onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
    required?: boolean;
    error?: boolean;
    hint?: string;
  }) => {
    const hintId = hint && label ? `${label.replaceAll(" ", "-")}-hint` : undefined;
    return (
      <label>
        {label}
        {required ? <span aria-hidden="true"> *</span> : null}
        <input
          aria-label={label}
          value={value}
          onChange={onChange}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={error && hintId ? hintId : undefined}
        />
        {error && hint ? <span id={hintId}>{hint}</span> : null}
      </label>
    );
  };

  const NumberInput = ({
    label,
    value,
    onChange,
    error,
    hint,
  }: {
    label?: string;
    value?: number;
    onChange?: (value: number) => void;
    error?: boolean;
    hint?: string;
  }) => {
    const hintId = hint && label ? `${label.replaceAll(" ", "-")}-hint` : undefined;
    return (
      <label>
        {label}
        <input
          aria-label={label}
          type="number"
          value={value}
          onChange={(e) => onChange?.(Number(e.target.value))}
          aria-invalid={error ? true : undefined}
          aria-describedby={error && hintId ? hintId : undefined}
        />
        {error && hint ? <span id={hintId}>{hint}</span> : null}
      </label>
    );
  };

  const Select = ({
    label,
    value,
    onChange,
    options,
    required,
    error,
    hint,
  }: {
    label?: string;
    value?: string;
    onChange?: (value: string) => void;
    options: { value: string; label: string }[];
    required?: boolean;
    error?: boolean;
    hint?: string;
  }) => {
    const hintId = hint && label ? `${label.replaceAll(" ", "-")}-hint` : undefined;
    return (
      <label>
        {label}
        {required ? <span aria-hidden="true"> *</span> : null}
        <select
          aria-label={label}
          aria-required={required ? true : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error && hintId ? hintId : undefined}
          value={value}
          onChange={(e) => onChange?.(e.target.value)}
        >
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        {error && hint ? (
          <span id={hintId} role="alert">
            {hint}
          </span>
        ) : null}
      </label>
    );
  };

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

  const Heading = ({
    children,
    level = 2,
    ref,
    ...props
  }: {
    children?: ReactNode;
    level?: number;
    ref?: Ref<HTMLHeadingElement>;
  }) => {
    const Tag = `h${level}` as "h2";
    return (
      <Tag ref={ref} {...props}>
        {children}
      </Tag>
    );
  };

  const useToast = () => ({ toast: toastSpy });
  const useDeviceContext = () => deviceContextRef;

  return {
    Alert: ({ title, children }: { title?: ReactNode; children?: ReactNode }) => (
      <div role="alert">
        <p>{title}</p>
        {children}
      </div>
    ),
    Badge: Pass,
    Breadcrumb: () => null,
    Button,
    Card: Pass,
    DataList,
    Divider: () => <hr />,
    Heading,
    Input,
    NumberInput,
    Select,
    Steps,
    Text: Pass,
    useToast,
    useDeviceContext,
  };
});

function renderTeamCreate() {
  return render(
    <MemoryRouter>
      <TeamCreate />
    </MemoryRouter>
  );
}

/** Renders TeamCreate behind a real route so a `navigate()` call is
 *  observable as the dashboard route's marker mounting — same convention
 *  as SignIn.test.tsx's renderSignInWithRoutes. */
function renderTeamCreateWithRoutes() {
  return render(
    <MemoryRouter initialEntries={["/demos/teams/new"]}>
      <Routes>
        <Route path="/demos/teams/new" element={<TeamCreate />} />
        <Route path="/demos/dashboard" element={<div data-testid="dashboard-page" />} />
      </Routes>
    </MemoryRouter>
  );
}

function fillTeamInfoStep() {
  fireEvent.change(screen.getByLabelText("Team Name"), { target: { value: "Scuderia Nova" } });
  fireEvent.change(screen.getByLabelText("Base City"), { target: { value: "Maranello" } });
  fireEvent.change(screen.getByLabelText("Team Principal"), { target: { value: "A. Rossi" } });
}

function fillCarSetupStep() {
  fireEvent.change(screen.getByLabelText("Chassis Designation"), { target: { value: "SN-01" } });
  fireEvent.change(screen.getByLabelText("Engine Supplier"), { target: { value: "Ferrari" } });
  fireEvent.change(screen.getByLabelText("Primary Livery Color"), { target: { value: "Red" } });
}

function advanceStep() {
  fireEvent.click(screen.getByRole("button", { name: /^next$/i }));
}

/** Drives the wizard through all three steps and clicks Register Team,
 *  leaving the success-beat timers pending for the caller to advance. */
function completeWizardAndRegister() {
  fillTeamInfoStep();
  advanceStep();
  fillCarSetupStep();
  advanceStep();
  fireEvent.click(screen.getByRole("button", { name: /^register team$/i }));
}

beforeEach(() => {
  vi.useFakeTimers();
  toastSpy.mockClear();
  deviceContextRef.reducedMotion = false;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("TeamCreate — registration success handoff", () => {
  it("confirms the registered team by name once the success beat settles", async () => {
    renderTeamCreateWithRoutes();
    completeWizardAndRegister();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100); // network delay + settle beat
    });

    expect(toastSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: expect.stringContaining("Scuderia Nova"),
        variant: "success",
      })
    );
  });

  it("keeps the wizard controls disabled from success through handoff", async () => {
    renderTeamCreateWithRoutes();
    completeWizardAndRegister();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(400); // network delay only — now in the success beat
    });

    expect(screen.getByRole("button", { name: /back/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /registered/i })).toBeDisabled();
    expect(screen.queryByTestId("dashboard-page")).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1400); // settle beat + post-toast handoff beat
    });

    expect(screen.getByTestId("dashboard-page")).toBeInTheDocument();
  });

  it("lands on the dashboard after the full handoff beat elapses", async () => {
    renderTeamCreateWithRoutes();
    completeWizardAndRegister();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1800); // network + settle + handoff
    });

    expect(screen.getByTestId("dashboard-page")).toBeInTheDocument();
  });

  it("shortens the success beat under reduced motion", async () => {
    deviceContextRef.reducedMotion = true;
    renderTeamCreateWithRoutes();
    completeWizardAndRegister();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(400); // network delay (not shortened)
      await vi.advanceTimersByTimeAsync(400); // well under the full 1400ms standard beat
    });

    expect(screen.getByTestId("dashboard-page")).toBeInTheDocument();
  });

  it("cannot fire Register Team twice", async () => {
    renderTeamCreate();
    fillTeamInfoStep();
    advanceStep();
    fillCarSetupStep();
    advanceStep();

    fireEvent.click(screen.getByRole("button", { name: /^register team$/i }));
    fireEvent.click(screen.getByRole("button", { name: /register/i }));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1800);
    });

    expect(toastSpy).toHaveBeenCalledTimes(1);
  });
});

describe("TeamCreate — step-change focus", () => {
  function stepHeading(name: string) {
    return screen.getByRole("heading", { level: 2, name });
  }

  it("does not steal focus on first mount", () => {
    renderTeamCreate();
    expect(document.body).toHaveFocus();
    expect(stepHeading("Team Info")).not.toHaveFocus();
  });

  it("moves focus to the new step heading after Next", () => {
    renderTeamCreate();
    fillTeamInfoStep();
    const next = screen.getByRole("button", { name: /^next$/i });
    next.focus();
    fireEvent.click(next);

    const heading = stepHeading("Car Setup");
    expect(heading).toHaveFocus();
    expect(heading).toHaveAttribute("tabindex", "-1");
    expect(document.body).not.toHaveFocus();
  });

  it("moves focus to the review heading after the second Next", () => {
    renderTeamCreate();
    fillTeamInfoStep();
    advanceStep();
    fillCarSetupStep();
    const next = screen.getByRole("button", { name: /^next$/i });
    next.focus();
    fireEvent.click(next);

    expect(stepHeading("Review")).toHaveFocus();
  });

  it("moves focus to the previous step heading on Back", () => {
    renderTeamCreate();
    fillTeamInfoStep();
    advanceStep();
    expect(stepHeading("Car Setup")).toHaveFocus();

    const back = screen.getByRole("button", { name: /^back$/i });
    back.focus();
    fireEvent.click(back);

    expect(stepHeading("Team Info")).toHaveFocus();
    expect(screen.getByLabelText("Team Name")).toHaveValue("Scuderia Nova");
  });

  it("moves focus back to Car Setup when leaving Review", () => {
    renderTeamCreate();
    fillTeamInfoStep();
    advanceStep();
    fillCarSetupStep();
    advanceStep();

    fireEvent.click(screen.getByRole("button", { name: /^back$/i }));
    expect(stepHeading("Car Setup")).toHaveFocus();
    expect(screen.getByLabelText("Chassis Designation")).toHaveValue("SN-01");
  });

  it("moves focus to Team Name when Next is clicked with every field empty", () => {
    renderTeamCreate();
    const next = screen.getByRole("button", { name: /^next$/i });
    expect(next.closest("form")).toHaveAttribute("novalidate");
    next.focus();
    fireEvent.click(next);

    const name = screen.getByLabelText("Team Name");
    expect(screen.getByText("Please fix the following:")).toBeInTheDocument();
    expect(screen.getAllByText("Team name is required.").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Base city is required.").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Team principal is required.").length).toBeGreaterThan(0);
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(name).toHaveAccessibleDescription("Team name is required.");
    expect(screen.getByLabelText("Base City")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Team Principal")).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByLabelText("Chassis Designation")).not.toBeInTheDocument();
    expect(stepHeading("Team Info")).not.toHaveFocus();
    expect(name).toHaveFocus();
    expect(next).not.toHaveFocus();

    next.focus();
    fireEvent.click(next);
    expect(name).toHaveFocus();
    expect(screen.getAllByText("Team name is required.").length).toBeGreaterThan(0);
    expect(screen.queryByLabelText("Chassis Designation")).not.toBeInTheDocument();
  });

  it("shows the same summary when the text fields hold only whitespace", () => {
    renderTeamCreate();
    fireEvent.change(screen.getByLabelText("Team Name"), { target: { value: "   " } });
    fireEvent.change(screen.getByLabelText("Base City"), { target: { value: " \t " } });
    fireEvent.change(screen.getByLabelText("Team Principal"), { target: { value: "  " } });
    fireEvent.click(screen.getByRole("button", { name: /^next$/i }));

    expect(screen.getByText("Please fix the following:")).toBeInTheDocument();
    expect(screen.getAllByText("Team name is required.").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Base city is required.").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Team principal is required.").length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Team Name")).toHaveFocus();
    expect(screen.queryByLabelText("Chassis Designation")).not.toBeInTheDocument();
  });

  it("drops a corrected team-info field from the summary before the next submit", () => {
    renderTeamCreate();
    fireEvent.click(screen.getByRole("button", { name: /^next$/i }));
    expect(screen.getAllByText("Team name is required.").length).toBeGreaterThan(0);

    fireEvent.change(screen.getByLabelText("Team Name"), { target: { value: "Scuderia Nova" } });

    expect(screen.queryByText("Team name is required.")).not.toBeInTheDocument();
    expect(screen.getAllByText("Base city is required.").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Team principal is required.").length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Team Name")).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByLabelText("Chassis Designation")).not.toBeInTheDocument();
  });

  it("moves focus to Founded when that is the only invalid team-info field", () => {
    renderTeamCreate();
    fillTeamInfoStep();
    fireEvent.change(screen.getByLabelText("Founded"), { target: { value: "1900" } });
    const next = screen.getByRole("button", { name: /^next$/i });
    next.focus();
    fireEvent.click(next);

    const founded = screen.getByLabelText("Founded");
    expect(founded).toHaveFocus();
    expect(founded).toHaveAttribute("aria-invalid", "true");
    expect(founded).toHaveAccessibleDescription("Founded year must be 1950–2026.");
    expect(screen.getByLabelText("Team Name")).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByLabelText("Chassis Designation")).not.toBeInTheDocument();
  });

  it("shows the car-setup summary when Next is clicked with that step empty", () => {
    renderTeamCreate();
    fillTeamInfoStep();
    advanceStep();

    const next = screen.getByRole("button", { name: /^next$/i });
    expect(next.closest("form")).toHaveAttribute("novalidate");
    fireEvent.click(next);

    expect(screen.getByText("Please fix the following:")).toBeInTheDocument();
    expect(screen.getAllByText("Chassis designation is required.").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Engine supplier is required.").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Livery color is required.").length).toBeGreaterThan(0);
    expect(screen.queryByRole("heading", { name: "Review" })).not.toBeInTheDocument();
  });

  it("moves focus to the first invalid car-setup field and does not change step", () => {
    renderTeamCreate();
    fillTeamInfoStep();
    advanceStep();
    fireEvent.change(screen.getByLabelText("Chassis Designation"), { target: { value: "SF-24" } });

    const next = screen.getByRole("button", { name: /^next$/i });
    next.focus();
    fireEvent.click(next);

    const engine = screen.getByLabelText("Engine Supplier");
    expect(screen.getByText("Please fix the following:")).toBeInTheDocument();
    expect(screen.getAllByText(/engine supplier is required/i).length).toBeGreaterThan(0);
    expect(engine).toHaveFocus();
    expect(engine).toHaveAttribute("aria-invalid", "true");
    expect(next).not.toHaveFocus();
    expect(stepHeading("Car Setup")).not.toHaveFocus();
    expect(screen.queryByRole("heading", { name: "Review" })).not.toBeInTheDocument();
  });

  it("moves focus to Chassis Designation when Next is clicked with car setup empty", () => {
    renderTeamCreate();
    fillTeamInfoStep();
    advanceStep();

    const next = screen.getByRole("button", { name: /^next$/i });
    next.focus();
    fireEvent.click(next);

    const chassis = screen.getByLabelText("Chassis Designation");
    expect(chassis).toHaveFocus();
    expect(chassis).toHaveAttribute("aria-invalid", "true");
    expect(next).not.toHaveFocus();
    expect(stepHeading("Car Setup")).not.toHaveFocus();
  });

  it("marks engine and livery required, and invalid when they block Next", () => {
    renderTeamCreate();
    fillTeamInfoStep();
    advanceStep();

    const chassis = screen.getByLabelText("Chassis Designation");
    const engine = screen.getByLabelText("Engine Supplier");
    const livery = screen.getByLabelText("Primary Livery Color");

    expect(chassis).toBeRequired();
    expect(engine).toHaveAttribute("aria-required", "true");
    expect(livery).toHaveAttribute("aria-required", "true");
    expect(screen.getAllByText("*", { exact: false }).length).toBeGreaterThanOrEqual(3);

    fireEvent.change(chassis, { target: { value: "X" } });
    fireEvent.click(screen.getByRole("button", { name: /^next$/i }));

    expect(screen.getByText("Please fix the following:")).toBeInTheDocument();
    expect(engine).toHaveAttribute("aria-invalid", "true");
    expect(livery).toHaveAttribute("aria-invalid", "true");
    expect(engine).toHaveAccessibleDescription("Engine supplier is required.");
    expect(livery).toHaveAccessibleDescription("Livery color is required.");
    expect(chassis).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByRole("heading", { name: "Review" })).not.toBeInTheDocument();

    fireEvent.change(engine, { target: { value: "Ferrari" } });
    expect(engine).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByText("Engine supplier is required.")).not.toBeInTheDocument();
    expect(livery).toHaveAttribute("aria-invalid", "true");
  });

  it("moves focus with Enter and Space from Next", async () => {
    vi.useRealTimers();
    const user = userEvent.setup({ delay: null });
    renderTeamCreate();
    fillTeamInfoStep();

    const next = screen.getByRole("button", { name: /^next$/i });
    next.focus();
    await user.keyboard("{Enter}");
    expect(stepHeading("Car Setup")).toHaveFocus();

    fireEvent.change(screen.getByLabelText("Chassis Designation"), { target: { value: "SF-24" } });
    fireEvent.change(screen.getByLabelText("Engine Supplier"), { target: { value: "Ferrari" } });
    fireEvent.change(screen.getByLabelText("Primary Livery Color"), { target: { value: "Red" } });

    const secondNext = screen.getByRole("button", { name: /^next$/i });
    secondNext.focus();
    await user.keyboard(" ");
    expect(stepHeading("Review")).toHaveFocus();
  });
});
