import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RialtoLocaleProvider } from "../../i18n/RialtoLocaleProvider";
import { frCA } from "../../i18n/locales/fr-CA";
import { Wizard } from "./Wizard";
import type { WizardErrors, WizardStep, WizardStepContext } from "./wizard-logic";

const user = userEvent.setup();

function Party({ values, errors, setValue }: WizardStepContext) {
  return (
    <label>
      Party size
      <input
        aria-invalid={errors.partySize ? true : undefined}
        value={String(values.partySize ?? "")}
        onChange={(e) => setValue("partySize", e.target.value)}
      />
      {errors.partySize ? <span>{errors.partySize}</span> : null}
    </label>
  );
}
function Room({ values, setValue }: WizardStepContext) {
  return (
    <label>
      Room for {String(values.partySize)}
      <input value={String(values.room ?? "")} onChange={(e) => setValue("room", e.target.value)} />
    </label>
  );
}
function Contact({ values, setValue }: WizardStepContext) {
  return (
    <label>
      Email
      <input
        value={String(values.email ?? "")}
        onChange={(e) => setValue("email", e.target.value)}
      />
    </label>
  );
}

const steps: WizardStep[] = [
  {
    id: "party",
    title: "Party",
    fields: ["partySize"],
    component: Party,
    validate: (v): WizardErrors => (v.partySize ? {} : { partySize: "Enter a party size" }),
  },
  {
    id: "room",
    title: "Room",
    fields: ["room"],
    component: Room,
    when: (v) => Number(v.partySize) >= 8,
  },
  { id: "contact", title: "Contact", fields: ["email"], component: Contact },
];

describe("Wizard", () => {
  it("shows a conditional step only when an earlier answer calls for it", async () => {
    render(<Wizard steps={steps} onSubmit={vi.fn()} />);
    expect(screen.queryByText("Room")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Party size"), "10");
    expect(screen.getByText("Room")).toBeInTheDocument();
    await user.clear(screen.getByLabelText("Party size"));
    await user.type(screen.getByLabelText("Party size"), "2");
    expect(screen.queryByText("Room")).not.toBeInTheDocument();
  });

  it("gives a dependent step the earlier values", async () => {
    render(<Wizard steps={steps} onSubmit={vi.fn()} />);
    await user.type(screen.getByLabelText("Party size"), "10");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByLabelText("Room for 10")).toBeInTheDocument();
  });

  it("blocks Next with an error and focuses the invalid field", async () => {
    render(<Wizard steps={steps} onSubmit={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Enter a party size")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("textbox")).toHaveFocus());
  });

  it("moves focus to the new step heading and announces the step", async () => {
    render(<Wizard steps={steps} onSubmit={vi.fn()} />);
    await user.type(screen.getByLabelText("Party size"), "2");
    await user.click(screen.getByRole("button", { name: "Next" }));
    const heading = screen.getByRole("heading", { name: "Contact" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByRole("status")).toHaveTextContent("Step 2 of 2: Contact");
  });

  it("advances with Enter and goes Back", async () => {
    render(<Wizard steps={steps} onSubmit={vi.fn()} />);
    await user.type(screen.getByLabelText("Party size"), "2{Enter}");
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText("Party size")).toHaveValue("2");
  });

  it("submits only reachable values and labels the last button Submit", async () => {
    const onSubmit = vi.fn();
    render(<Wizard steps={steps} onSubmit={onSubmit} initialValues={{ room: "stale" }} />);
    await user.type(screen.getByLabelText("Party size"), "2");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.type(screen.getByLabelText("Email"), "a@b.co");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(onSubmit).toHaveBeenCalledWith({ partySize: "2", email: "a@b.co" });
  });

  it("shows an alert when submit fails", async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error("x"));
    render(<Wizard steps={steps} onSubmit={onSubmit} initialValues={{ partySize: "2" }} />);
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("We could not submit this");
  });

  it("takes its own strings from the locale", () => {
    render(
      <RialtoLocaleProvider messages={frCA}>
        <Wizard steps={steps} onSubmit={vi.fn()} />
      </RialtoLocaleProvider>
    );
    expect(screen.getByRole("button", { name: "Suivant" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Étape 1 sur 2 : Party");
  });

  it("keeps focus where the user types after a blocked Next", async () => {
    function Two({ errors, values, setValue }: WizardStepContext) {
      return (
        <>
          {(["a", "b"] as const).map((name) => (
            <input
              key={name}
              aria-label={name}
              aria-invalid={errors[name] ? true : undefined}
              value={String(values[name] ?? "")}
              onChange={(e) => setValue(name, e.target.value)}
            />
          ))}
        </>
      );
    }
    const two: WizardStep[] = [
      {
        id: "two",
        title: "Two",
        fields: ["a", "b"],
        component: Two,
        validate: () => ({ a: "Need a", b: "Need b" }),
      },
    ];
    render(<Wizard steps={two} onSubmit={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(screen.getByLabelText("a")).toHaveFocus());
    await user.click(screen.getByLabelText("b"));
    await user.keyboard("x");
    expect(screen.getByLabelText("b")).toHaveFocus();
  });
});
