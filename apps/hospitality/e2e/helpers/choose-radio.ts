import type { Locator } from "@playwright/test";
import { expect } from "@playwright/test";

/**
 * Selects a Rialto radio by clicking its visible label text, then asserts it is checked.
 *
 * `radio.check({ force: true })` failed in run 49714634733 with "Clicking the checkbox did not
 * change its state" (#12468). The root cause is unproven. The Rialto `Radio` input is
 * `position: absolute; inset: 0; opacity: 0; pointer-events: none` inside its `<label>`, so a
 * forced click lands on the label. Candidates: `force` skips the stable, scroll and
 * receives-events checks while the layout shifts after the "may have gone through" alert, or
 * Playwright's one-shot state read after the click races the React commit of the controlled
 * radio. Clicking the label text (with the normal actionability checks) and then asserting with
 * the retrying `toBeChecked()` addresses both.
 *
 * The label text is matched whole-start, not `{ exact: true }`: Rialto renders an option's
 * description inside the same text element, so an exact match finds nothing for options that
 * carry one (e.g. "Cancel, notify & refund").
 */
export async function chooseRadio(scope: Locator, radio: Locator, labelText: string) {
  const label = new RegExp(`^${labelText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
  await scope.getByText(label).click();
  await expect(radio).toBeChecked();
}

/** Clicks the `<label>` around an input (what a tap on its text does); the input itself ignores pointers. */
async function clickWrappingLabel(input: Locator) {
  await input.evaluate((el) => {
    const label = el.closest("label");
    if (!label) throw new Error("input has no wrapping <label> to click");
    label.click();
  });
}

/**
 * Sets a Rialto checkbox by clicking the `<label>` that wraps it, then asserts the new state.
 *
 * Same trap as `chooseRadio` (#12468): the native input is `opacity: 0; pointer-events: none`, so
 * a forced check/uncheck can miss the label and leave the state unchanged. Clicking the wrapping
 * label is what a person does, and `toBeChecked` retries until the toggle lands.
 */
export async function setCheckbox(checkbox: Locator, checked: boolean) {
  await clickWrappingLabel(checkbox);
  if (checked) await expect(checkbox).toBeChecked();
  else await expect(checkbox).not.toBeChecked();
}

/** Selects a Rialto radio by clicking the `<label>` that wraps it, then asserts it is checked. */
export async function chooseRadioInput(radio: Locator) {
  await clickWrappingLabel(radio);
  await expect(radio).toBeChecked();
}
