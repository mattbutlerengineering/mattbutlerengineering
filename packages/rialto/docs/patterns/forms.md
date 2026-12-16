# Forms

Collect data from a guest or staff member, validate it, and say clearly what happened.

## When to use

Any screen that takes more than one value and submits it. For a single value that applies immediately (a toggle), no form is needed. For long multi-step flows, use [`Wizard`](../wizard.md): it draws `Steps` from the live step list and owns the form state, validation and navigation.

## Components

`Form`, `FormField`, `Input`, `TextArea`, `NumberInput`, `Select`, `Button`, `Toast`. Pick each field with the [decision tree](../decision-tree/index.md). Validation detail: [form validation](../quick-reference/form-validation.md).

## Anatomy

1. Fields in one column, in the order a person would say them aloud.
2. Each field is a `FormField` around one control that has its own label.
3. Error summary above the fields (on by default in `Form`).
4. Actions at the end: primary on the leading side, `Close` or `Discard` after it.

## States

- **Default**: no errors shown before the first submit attempt.
- **Invalid**: submit is blocked, the summary lists the problems, each field shows its message.
- **Submitting**: the primary button is `loading`; fields stay readable.
- **Success**: a `Toast` for a quick result, or navigate away; never leave a filled form with no sign it saved.
- **Server error**: an `Alert` above the form with what happened and how to fix it ([message templates](../content/message-templates.md)).
- **Dirty exit**: leaving with unsaved edits asks first ([destructive confirmation](destructive-confirmation.md)).

## Accessibility

- Every control has a visible label; placeholders are examples only.
- A failed submit announces the summary; focus stays where it is, and each summary item links to its field.
- Required is stated in the label text, not by colour.
- Enter submits from a single-line field.

## Do and don't

| Do                                              | Don't                                               |
| ----------------------------------------------- | --------------------------------------------------- |
| Validate on submit, then on blur once attempted | Show errors on a field before the person touched it |
| Say how to fix it: `Enter a time after 5:00 PM` | `Invalid input`                                     |
| Keep the form values after a server error       | Clear the form on failure                           |
| Use one primary button                          | Two filled buttons side by side                     |

## Worked example

```tsx
import { Button, Form, FormField, Input, Stack, useToast } from "@mattbutlerengineering/rialto";
import { useState } from "react";

export function AddGuestForm({ save }: { save: (name: string, email: string) => Promise<void> }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const { toast } = useToast();

  return (
    <Form
      onValidSubmit={async () => {
        await save(name, email);
        toast({ title: "Guest added", variant: "success" });
      }}
    >
      <Stack gap="md">
        <FormField name="name" validate={() => (name ? undefined : "Enter the guest's name")}>
          <Input label="Name" value={name} onChange={(event) => setName(event.target.value)} />
        </FormField>
        <FormField
          name="email"
          validate={() =>
            email.includes("@") ? undefined : "Enter an email address, like maria@example.com"
          }
        >
          <Input label="Email" value={email} onChange={(event) => setEmail(event.target.value)} />
        </FormField>
        <Button type="submit">Add guest</Button>
      </Stack>
    </Form>
  );
}
```
