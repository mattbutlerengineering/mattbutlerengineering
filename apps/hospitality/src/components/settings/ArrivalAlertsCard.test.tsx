import { afterEach, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ArrivalAlertsCard } from "./ArrivalAlertsCard.js";

afterEach(() => localStorage.clear());

it("keeps the chime muted on this device", async () => {
  render(<ArrivalAlertsCard />);
  const mute = screen.getByRole("switch", { name: "Mute arrival chime" });
  expect(mute).not.toBeChecked();
  await userEvent.click(mute);
  expect(localStorage.getItem("mbe-hospitality-arrival-chime-muted")).toBe("true");
  expect(mute).toBeChecked();
});
