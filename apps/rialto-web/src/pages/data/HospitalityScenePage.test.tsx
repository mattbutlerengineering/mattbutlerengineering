import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HospitalityScenePage } from "./HospitalityScenePage.js";

describe("HospitalityScenePage", () => {
  it("renders all five hospitality vignettes in the gallery", () => {
    render(<HospitalityScenePage />);
    expect(screen.getByRole("img", { name: "Holding the door open" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Pulling out a chair" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Lighting a table candle" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Pouring a glass of wine" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Lifting a cloche" })).toBeInTheDocument();
  });

  it("toggles pause and switches size across the gallery", async () => {
    const user = userEvent.setup();
    render(<HospitalityScenePage />);

    const door = screen.getByRole("img", { name: "Holding the door open" });
    expect(door).toHaveAttribute("data-paused", "false");
    expect(door.className).toMatch(/sizeLg/);

    await user.click(screen.getByRole("button", { name: "Pause" }));
    expect(screen.getByRole("img", { name: "Holding the door open" })).toHaveAttribute(
      "data-paused",
      "true"
    );
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "sm" }));
    expect(screen.getByRole("img", { name: "Holding the door open" }).className).toMatch(/sizeSm/);
  });
});
