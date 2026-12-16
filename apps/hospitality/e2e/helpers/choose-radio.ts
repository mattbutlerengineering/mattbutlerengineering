import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";

function startsWith(text: string) {
  return new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
}

/**
 * Selects a Rialto radio by clicking its visible label text, then asserts it is checked.
 *
 * A forced `radio.check()` failed in run 49714634733 with "Clicking the checkbox did not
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
export async function chooseRadio(scope: Locator | Page, radio: Locator, labelText: string) {
  await scope.getByText(startsWith(labelText)).click();
  await expect(radio).toBeChecked();
}

/**
 * Sets a Rialto checkbox by clicking its visible label text, then asserts the new state.
 *
 * Same trap as `chooseRadio` (#12468): the native input is `opacity: 0; pointer-events: none`, so
 * a forced check/uncheck can miss the label and leave the state unchanged. Clicking the label text
 * is what a person does and keeps Playwright's actionability checks; `toBeChecked` retries until
 * the toggle lands. The text is matched whole-start, like `chooseRadio`.
 */
export async function setCheckbox(
  scope: Locator | Page,
  checkbox: Locator,
  labelText: string | RegExp,
  checked: boolean
) {
  await scope.getByText(labelText instanceof RegExp ? labelText : startsWith(labelText)).click();
  if (checked) await expect(checkbox).toBeChecked();
  else await expect(checkbox).not.toBeChecked();
}
