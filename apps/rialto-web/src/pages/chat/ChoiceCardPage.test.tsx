import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChoiceCardPage } from "./ChoiceCardPage";

function section(title: string): HTMLElement {
  const heading = screen.getByRole("heading", { name: title });
  const root = heading.parentElement;
  if (!root) throw new Error(`missing section ${title}`);
  return root;
}

describe("ChoiceCardPage demo status", () => {
  it("keeps Single choice unchanged when Multiple choice sends Patio", async () => {
    const user = userEvent.setup();
    render(<ChoiceCardPage />);

    const single = section("Single choice with Other");
    const multi = section("Multiple choice");

    expect(within(single).getByRole("status")).toHaveTextContent("Answer or skip to send.");

    await user.click(within(multi).getByRole("checkbox", { name: "Patio" }));
    await user.click(within(multi).getByRole("button", { name: "Send answer" }));

    expect(within(single).getByRole("status")).toHaveTextContent("Answer or skip to send.");
    expect(within(single).queryByText("Sent: Patio")).not.toBeInTheDocument();
    expect(within(multi).getByRole("status")).toHaveTextContent("Sent: Patio");
  });
});
