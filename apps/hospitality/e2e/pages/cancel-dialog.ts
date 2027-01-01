import type { Locator } from "@playwright/test";

/** Staff must say why before they can cancel. Other dialogs called `name` need nothing here. */
export async function chooseCancelReason(dialog: Locator, name = "Cancel Reservation") {
  if (name !== "Cancel Reservation") return;
  await dialog.getByRole("combobox", { name: /reason/i }).click();
  await dialog.page().getByRole("option", { name: "Guest Cancelled" }).click();
}
