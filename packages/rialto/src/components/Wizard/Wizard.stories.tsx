import type { Meta, StoryObj } from "@storybook/react-vite";
import { Input } from "../Input";
import { Wizard } from "./Wizard";
import type { WizardStep, WizardStepContext } from "./wizard-logic";

const meta: Meta<typeof Wizard> = {
  title: "Navigation/Wizard",
  component: Wizard,
  parameters: { layout: "padded" },
  tags: ["autodocs"],
  argTypes: { onSubmit: { action: "submitted" } },
};

export default meta;
type Story = StoryObj<typeof Wizard>;

function field(name: string, label: string) {
  return function Field({ values, errors, setValue }: WizardStepContext) {
    return (
      <Input
        label={label}
        value={String(values[name] ?? "")}
        error={Boolean(errors[name])}
        hint={errors[name]}
        onChange={(e) => setValue(name, e.target.value)}
      />
    );
  };
}

const required =
  (name: string, message: string) =>
  (values: Record<string, unknown>): Record<string, string> =>
    values[name] ? {} : { [name]: message };

const steps: WizardStep[] = [
  {
    id: "party",
    title: "Party size",
    fields: ["partySize"],
    component: field("partySize", "Guests"),
    validate: required("partySize", "Enter how many guests"),
  },
  {
    id: "room",
    title: "Private room",
    description: "Parties of 8 or more can book a room.",
    fields: ["room"],
    component: field("room", "Room"),
    when: (values) => Number(values.partySize) >= 8,
  },
  {
    id: "date",
    title: "Date and time",
    fields: ["date"],
    component: field("date", "Date"),
    validate: required("date", "Pick a date"),
  },
  {
    id: "dietary",
    title: "Dietary needs",
    description: "Optional. Tell the kitchen about allergies.",
    fields: ["dietary"],
    component: field("dietary", "Allergies or requirements"),
  },
  {
    id: "contact",
    title: "Contact",
    fields: ["email"],
    component: field("email", "Email"),
    validate: required("email", "Enter an email"),
  },
];

/** Enter 8 or more guests to add the Private room step. */
export const ConditionalStep: Story = { args: { steps } };

export const Persisted: Story = { args: { steps, persistKey: "storybook-wizard" } };
