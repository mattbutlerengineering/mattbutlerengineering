import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { OverrideDetails } from "./OverrideDetails.js";

describe("OverrideDetails (#15072)", () => {
  it("shows why staff booked past a limit", () => {
    render(<OverrideDetails reason="Regular, OK'd by Ana" />);
    expect(screen.getByRole("group", { name: "Booked past a limit" })).toHaveTextContent(
      "Regular, OK'd by Ana"
    );
  });

  it.each([null, undefined, "  "])("shows nothing for an ordinary booking (%j)", (reason) => {
    const { container } = render(<OverrideDetails reason={reason} />);
    expect(container).toBeEmptyDOMElement();
  });
});
