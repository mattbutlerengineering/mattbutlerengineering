import {
  Input,
  Wizard,
  type WizardStep,
  type WizardStepContext,
} from "@mattbutlerengineering/rialto";
import { useState } from "react";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { PropsTable } from "../components/PropsTable";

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

export const STEPS: WizardStep[] = [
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
    component: field("room", "Room name"),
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

export function WizardPage() {
  const [submitted, setSubmitted] = useState<string>("");

  return (
    <ComponentPageLayout
      name="Wizard"
      description="A multi-step form with conditional and dependent steps. Steps appear and disappear as answers change, stale answers are discarded, and Next waits for the step to validate."
    >
      <Section title="Conditional step">
        <Wizard steps={STEPS} onSubmit={(values) => setSubmitted(JSON.stringify(values))} />
        {submitted ? <p>Submitted: {submitted}</p> : null}
      </Section>

      <Section title="Props">
        <PropsTable component="Wizard" />
      </Section>
    </ComponentPageLayout>
  );
}
