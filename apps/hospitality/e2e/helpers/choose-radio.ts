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
