import { beforeAll, describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChatPanelPage } from "./ChatPanelPage";
import { FieldDiffPage } from "./FieldDiffPage";

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = () => {};
});

function chat() {
  return screen.getByRole("group", { name: "Chat" });
}

describe("Chat Panel demo confirmation reply", () => {
  it("prints the edited proposal fields after Confirm", async () => {
    const user = userEvent.setup();
    render(<ChatPanelPage />);

    await user.click(screen.getByRole("button", { name: /Book a table/ }));
    const panel = chat();
    const partySize = await within(panel).findByRole("spinbutton", { name: "Party size" });
    await user.clear(partySize);
    await user.type(partySize, "8");
    await user.click(within(panel).getByRole("button", { name: "Confirm action" }));

    expect(
      await within(panel).findByText("Booked. Avery Chen, party of 8, Friday at 7:00 PM.")
    ).toBeInTheDocument();
    expect(
      within(panel).queryByText("Booked. Avery Chen, party of 4, Friday at 7:00 PM.")
    ).not.toBeInTheDocument();
  });

  it("prints an edited guest name in the confirmation reply", async () => {
    const user = userEvent.setup();
    render(<ChatPanelPage />);

    await user.click(screen.getByRole("button", { name: /Book a table/ }));
    const panel = chat();
    const guest = await within(panel).findByRole("textbox", { name: "Guest" });
    await user.clear(guest);
    await user.type(guest, "Jordan Hale");
    await user.click(within(panel).getByRole("button", { name: "Confirm action" }));

    expect(
      await within(panel).findByText("Booked. Jordan Hale, party of 4, Friday at 7:00 PM.")
    ).toBeInTheDocument();
  });
});

describe("Field Diff chat demo confirmation reply", () => {
  it("prints reverted and edited fields after Confirm", async () => {
    const user = userEvent.setup();
    render(<FieldDiffPage />);

    await user.click(
      screen.getByRole("button", { name: "Change Avery's booking to 6 people at 8" })
    );
    const panel = chat();
    await user.click(await within(panel).findByRole("button", { name: "Revert Time" }));
    const partySize = within(panel).getByRole("spinbutton", { name: "Party size" });
    await user.clear(partySize);
    await user.type(partySize, "2");
    await user.click(within(panel).getByRole("button", { name: "Confirm action" }));

    expect(
      await within(panel).findByText("Changed. Avery Chen, party of 2, Friday at 7:00 PM.")
    ).toBeInTheDocument();
    expect(
      within(panel).queryByText("Changed. Avery Chen, party of 6, Friday at 8:00 PM.")
    ).not.toBeInTheDocument();
  });
});
