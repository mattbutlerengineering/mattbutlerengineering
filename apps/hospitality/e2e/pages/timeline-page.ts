import type { Locator, Page } from "@playwright/test";

/** Locators and flows shared by the timeline specs (ADR-056). Assertions stay in the specs. */
export class TimelinePage {
  constructor(private readonly page: Page) {}

  block(reservationId: string): Locator {
    return this.page.getByTestId(`reservation-block-${reservationId}`);
  }

  /** The block of the party a walk-in just seated; its id is minted by the mock. */
  get walkInBlock(): Locator {
    return this.page.getByTestId(/^reservation-block-res_e2e_walkin_/);
  }

  get palette(): Locator {
    return this.page.getByRole("dialog", { name: "Command palette", exact: true });
  }

  get paletteSearch(): Locator {
    return this.palette.getByRole("combobox", { name: "Search commands", exact: true });
  }

  get walkInDialog(): Locator {
    return this.page.getByRole("dialog", { name: "Seat walk-in" });
  }

  /** Opens the walk-in dialog from the command palette, which can sit over an open surface. */
  async openWalkInFromPalette(): Promise<Locator> {
    await this.page.keyboard.press("ControlOrMeta+k");
    await this.paletteSearch.fill("walk");
    await this.page.keyboard.press("Enter");
    return this.walkInDialog;
  }

  /** Seats a walk-in from the toolbar button. */
  async seatWalkInNow(): Promise<void> {
    await this.page.getByRole("button", { name: "Walk-in", exact: true }).click();
    await this.walkInDialog.getByRole("button", { name: "Seat now" }).click();
  }
}
