import type { Locator } from "@playwright/test";
import { expect } from "@playwright/test";

/**
 * Selects a Rialto radio by clicking its visible label text, then asserts it is checked.
 *
 * The Rialto `Radio` input is `opacity: 0; pointer-events: none` inside a `<label>`, so
 * `radio.check({ force: true })` clicks the input's box without reaching the label and the
 * browser never toggles it ("Clicking the checkbox did not change its state", #12468). A click on
 * the label text is what a person does and toggles the input through the label.
 */
export async function chooseRadio(scope: Locator, radio: Locator, labelText: string) {
  await scope.getByText(labelText).click();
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
