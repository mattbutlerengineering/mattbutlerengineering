# Wizard

A multi-step form whose steps can be conditional or depend on earlier answers. It lives in rialto because it holds no app state: the consumer passes steps, seed values and a submit handler. `Steps` stays the presentational indicator and `Wizard` drives it from the live step list.

## Define steps

```tsx
import { Wizard, type WizardStep } from "@mattbutlerengineering/rialto";

const steps: WizardStep[] = [
  { id: "party", title: t("party"), fields: ["size"], component: PartyStep, schema: partySchema },
  {
    id: "room",
    title: t("room"),
    fields: ["room"],
    component: RoomStep,
    when: (values) => Number(values.size) >= 8,
  },
];

<Wizard steps={steps} onSubmit={save} persistKey="booking" />;
```

- `fields` names the values a step owns. When `when(values)` hides a step, the values it owns are discarded, and a step hidden as a result is pruned too.
- A step component receives `values` (every reachable answer, so it can read earlier ones), `errors` for its fields and `setValue(field, value)`. Mark an invalid control `aria-invalid="true"`: the wizard focuses the first one after a blocked Next.
- Validate with `schema` (anything with a Zod-style `safeParse`, given only the step's own fields) or a hand-written `validate(values)` returning `{ field: message }`.
- `onSubmit` receives the reachable values only. A rejected promise shows an alert; the answers stay.

## Behavior

- Back and Next skip hidden steps. Next is blocked until the step validates; on the last step it validates every step and returns to the first one that fails.
- Clicking a step in the indicator goes back freely and forward only when every earlier step still validates, so editing an early answer invalidates the later ones.
- `persistKey` saves answers and the current step to `sessionStorage` (or the `storage` prop) and clears them after a successful submit.
- Focus moves to the new step heading, each change is announced ("Step 2 of 3: Room"), and Enter advances.
- The step list is synchronous. For a server lookup, fetch first and put the result in `values` (or in a closure) so `when` stays pure.

## Scope and decisions

- **Component-hosted flows only.** `Wizard` owns its step state. Venue onboarding is not migrated: its steps are router routes under `OnboardingLayout`, its progress rail lives in a separate brand panel, and its progress is saved server-side, so an in-component step host does not fit. Moving it would be its own routing PR.
- **No form library.** State is internal, and `schema` only needs a `safeParse`, so Zod works without a dependency.
- **The step list is synchronous.** See Behavior for how to handle a server lookup.

## Strings

Back, Next, Submit, the step announcement and the submit-failed alert come from the locale dictionary (`wizard*` keys, [ADR-028](../../../docs/adr/ADR-028-rialto-localization-through-context.md)). Step titles and step content belong to the consumer; app code passes translated strings.

Use `useWizard` directly to render your own chrome.
