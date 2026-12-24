import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { RialtoLocaleProvider } from "../../i18n/RialtoLocaleProvider";
import { esMX } from "../../i18n/locales/es-MX";
import { AgentActivity, type AgentActivityStep } from "./AgentActivity";

const running: AgentActivityStep = { id: "1", label: "Checking reservations", status: "running" };
const done: AgentActivityStep = { id: "2", label: "Looked up the guest", status: "done" };
const failed: AgentActivityStep = {
  id: "3",
  label: "Moving the booking",
  status: "failed",
  detail: "The table was already taken.",
};

describe("AgentActivity", () => {
  it("renders nothing when there are no steps", () => {
    const { container } = render(<AgentActivity steps={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("lists each step with its status in words", () => {
    render(<AgentActivity steps={[done, running, failed]} />);
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Looked up the guest");
    expect(items[0]).toHaveTextContent("Done");
    expect(items[1]).toHaveTextContent("Checking reservations");
    expect(items[1]).toHaveTextContent("Running");
    expect(items[2]).toHaveTextContent("Failed");
  });

  it("is not a live region: the panel owns the one announcement", () => {
    const { container } = render(<AgentActivity steps={[running, done]} />);
    expect(container.querySelector("[aria-live]")).toBeNull();
    expect(container.querySelector("[role='status']")).toBeNull();
    expect(container.querySelector("[role='alert']")).toBeNull();
  });

  it("collapses to a summary once every step is done", () => {
    render(<AgentActivity steps={[done, { ...done, id: "4" }]} />);
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "2 steps done" })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
  });

  it("uses the singular for one step", () => {
    render(<AgentActivity steps={[done]} />);
    expect(screen.getByRole("button", { name: "1 step done" })).toBeInTheDocument();
  });

  it("expands the collapsed summary on press", async () => {
    const user = userEvent.setup();
    render(<AgentActivity steps={[done]} />);
    await user.click(screen.getByRole("button", { name: "1 step done" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "1 step done" })).toHaveAttribute(
      "aria-expanded",
      "true"
    );
  });

  it("stays open while a step runs, and collapses when it finishes", () => {
    const { rerender } = render(<AgentActivity steps={[running]} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    rerender(<AgentActivity steps={[{ ...running, status: "done" }]} />);
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
  });

  it("stays open when a step failed, so the failure is not hidden", () => {
    render(<AgentActivity steps={[done, failed]} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("keeps a step's detail behind its own toggle", async () => {
    const user = userEvent.setup();
    render(<AgentActivity steps={[failed]} />);
    expect(screen.queryByText("The table was already taken.")).toBeNull();
    const toggle = screen.getByRole("button", { name: /Moving the booking/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(screen.getByText("The table was already taken.")).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });

  it("gives a step with no detail no toggle", () => {
    render(<AgentActivity steps={[running]} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("labels the group", () => {
    render(<AgentActivity steps={[running]} />);
    expect(screen.getByRole("group", { name: "Agent activity" })).toBeInTheDocument();
  });

  it("speaks the locale", () => {
    render(
      <RialtoLocaleProvider messages={esMX}>
        <AgentActivity steps={[running, failed]} />
      </RialtoLocaleProvider>
    );
    expect(screen.getByRole("group", { name: esMX.agentActivity })).toBeInTheDocument();
    expect(screen.getByText(esMX.agentStepRunning)).toBeInTheDocument();
    expect(screen.getByText(esMX.agentStepFailed)).toBeInTheDocument();
  });

  it("has no axe violations open or collapsed", async () => {
    const { container, rerender } = render(<AgentActivity steps={[running, failed]} />);
    const rules = { "color-contrast": { enabled: false } };
    expect(await axe(container, { rules })).toHaveNoViolations();
    rerender(<AgentActivity steps={[done]} />);
    expect(await axe(container, { rules })).toHaveNoViolations();
  });

  it("renders optional per-step icon and marks running step for shimmer sweep", () => {
    render(
      <AgentActivity steps={[{ ...running, icon: <svg data-testid="step-custom-icon" /> }]} />
    );
    expect(screen.getByTestId("step-custom-icon")).toBeInTheDocument();
    expect(screen.getByText("Checking reservations")).toHaveAttribute("data-shimmer", "true");
  });
});
