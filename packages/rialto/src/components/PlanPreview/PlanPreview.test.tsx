import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { RialtoLocaleProvider } from "../../i18n/RialtoLocaleProvider";
import { esMX } from "../../i18n/locales/es-MX";
import { PlanPreview, type PlanStep } from "./PlanPreview";

const steps: readonly PlanStep[] = [
  { id: "a", label: "Find the 7pm bookings" },
  { id: "b", label: "Move them to 8pm" },
  { id: "c", label: "Message the guests" },
];

describe("PlanPreview", () => {
  it("lists the steps in order under a counted heading", () => {
    render(<PlanPreview steps={steps} onProceed={() => {}} onCancel={() => {}} />);
    expect(screen.getByRole("heading", { name: "Plan: 3 steps" })).toBeInTheDocument();
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Find the 7pm bookings");
    expect(items[2]).toHaveTextContent("Message the guests");
  });

  it("offers Proceed, Edit and Cancel before it starts", async () => {
    const user = userEvent.setup();
    const onProceed = vi.fn();
    const onEdit = vi.fn();
    const onCancel = vi.fn();
    render(<PlanPreview steps={steps} onProceed={onProceed} onEdit={onEdit} onCancel={onCancel} />);
    await user.click(screen.getByRole("button", { name: "Proceed" }));
    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onProceed).toHaveBeenCalledOnce();
    expect(onEdit).toHaveBeenCalledOnce();
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("leaves Edit out when the host gives no way to edit", () => {
    render(<PlanPreview steps={steps} onProceed={() => {}} onCancel={() => {}} />);
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("marks done, current and next steps in words once it runs", () => {
    render(<PlanPreview steps={steps} progress={1} onProceed={() => {}} onCancel={() => {}} />);
    const items = screen.getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("Done");
    expect(items[1]).toHaveTextContent("In progress");
    expect(items[1]).toHaveAttribute("aria-current", "step");
    expect(items[2]).toHaveTextContent("Next");
  });

  it("drops the buttons once it runs, so a plan cannot start twice", () => {
    render(<PlanPreview steps={steps} progress={0} onProceed={() => {}} onCancel={() => {}} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows every step done when progress reaches the end", () => {
    render(<PlanPreview steps={steps} progress={3} onProceed={() => {}} onCancel={() => {}} />);
    const items = screen.getAllByRole("listitem");
    expect(items.every((item) => item.textContent?.includes("Done"))).toBe(true);
    expect(items.some((item) => item.hasAttribute("aria-current"))).toBe(false);
  });

  it("shows no status words before it starts", () => {
    render(<PlanPreview steps={steps} onProceed={() => {}} onCancel={() => {}} />);
    expect(screen.queryByText("Next")).toBeNull();
  });

  it("disables the buttons and says why when held", () => {
    render(
      <PlanPreview
        steps={steps}
        onProceed={() => {}}
        onCancel={() => {}}
        heldReason="Another chat is saving a change."
      />
    );
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Proceed" })).toHaveAccessibleDescription(
      "Another chat is saving a change."
    );
  });

  it("is a named group, not a landmark, so several plans in one chat do not repeat a region", () => {
    render(
      <>
        <PlanPreview steps={steps} onProceed={() => {}} onCancel={() => {}} />
        <PlanPreview steps={steps} progress={0} onProceed={() => {}} onCancel={() => {}} />
      </>
    );
    expect(screen.queryAllByRole("region")).toHaveLength(0);
    expect(screen.getAllByRole("group", { name: "Plan: 3 steps" })).toHaveLength(2);
  });

  it("is not a live region", () => {
    const { container } = render(
      <PlanPreview steps={steps} progress={1} onProceed={() => {}} onCancel={() => {}} />
    );
    expect(container.querySelector("[aria-live],[role='status'],[role='alert']")).toBeNull();
  });

  it("speaks the locale", () => {
    render(
      <RialtoLocaleProvider messages={esMX}>
        <PlanPreview steps={steps} onProceed={() => {}} onCancel={() => {}} />
      </RialtoLocaleProvider>
    );
    expect(screen.getByRole("button", { name: esMX.planProceed })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: esMX.planHeading(3) })).toBeInTheDocument();
  });

  it("has no axe violations before and while it runs", async () => {
    const { container, rerender } = render(
      <PlanPreview steps={steps} onProceed={() => {}} onEdit={() => {}} onCancel={() => {}} />
    );
    const rules = { "color-contrast": { enabled: false } };
    expect(await axe(container, { rules })).toHaveNoViolations();
    rerender(<PlanPreview steps={steps} progress={1} onProceed={() => {}} onCancel={() => {}} />);
    expect(await axe(container, { rules })).toHaveNoViolations();
  });

  it("harmonizes the current step indicator with AgentActivity shimmer and ring", () => {
    const { container } = render(
      <PlanPreview steps={steps} progress={1} onProceed={() => {}} onCancel={() => {}} />
    );
    expect(screen.getByText("Move them to 8pm")).toHaveAttribute("data-shimmer", "true");
    expect(container.querySelector('[class*="currentRing"]')).not.toBeNull();
    expect(container.firstElementChild).toHaveAttribute("data-reduced-motion", "true");
  });

  it("lets staff toggle steps off before proceeding and passes selected ids", async () => {
    const user = userEvent.setup();
    const onProceed = vi.fn();
    render(<PlanPreview steps={steps} onProceed={onProceed} onCancel={() => {}} />);

    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(3);
    expect(checkboxes.every((cb) => (cb as HTMLInputElement).checked)).toBe(true);

    await user.click(checkboxes[1]!);
    await user.click(screen.getByRole("button", { name: "Proceed (2/3)" }));
    expect(onProceed).toHaveBeenCalledWith(["a", "c"]);
  });

  it("disables Proceed when all steps are unchecked without rendering a live region", async () => {
    const user = userEvent.setup();
    const onProceed = vi.fn();
    const { container } = render(
      <PlanPreview steps={steps} onProceed={onProceed} onCancel={() => {}} />
    );

    for (const cb of screen.getAllByRole("checkbox")) {
      await user.click(cb);
    }

    const proceed = screen.getByRole("button", { name: "Proceed (0/3)" });
    expect(proceed).toBeDisabled();
    expect(proceed).toHaveAccessibleDescription("Select at least one step to proceed.");
    expect(container.querySelector("[aria-live],[role='status'],[role='alert']")).toBeNull();
  });
});
