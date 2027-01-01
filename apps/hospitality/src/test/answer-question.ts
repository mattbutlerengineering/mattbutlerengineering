import { fireEvent, screen, within } from "@testing-library/react";

/** Goes ahead in the open `ConfirmButton` question by pressing its button of that name. */
export function goAhead(confirmLabel: string | RegExp) {
  fireEvent.click(
    within(screen.getByRole("alertdialog")).getByRole("button", { name: confirmLabel })
  );
}
