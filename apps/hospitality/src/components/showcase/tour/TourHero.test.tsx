import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import enUS from "../../../i18n/catalogs/en-US.json";
import { STAGES } from "./tour-script.js";
import { TourHero } from "./TourHero.js";

const copy = enUS.showcase;

describe("TourHero", () => {
  it("keeps the section's anchors: #hero, data-scene=hero, one h1 and the link to #prep", () => {
    const { container } = render(<TourHero onSignIn={vi.fn()} signingIn={false} />);
    const root = container.querySelector("#hero");
    expect(root).toHaveAttribute("data-scene", "hero");
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([
      copy.scenes.hero.heading,
    ]);
    expect(screen.getByRole("link", { name: copy.hero.start })).toHaveAttribute("href", "#prep");
  });

  it("has exactly one Sign In button, and it signs in", () => {
    const onSignIn = vi.fn();
    render(<TourHero onSignIn={onSignIn} signingIn={false} />);
    const buttons = screen.getAllByRole("button", { name: /sign in/i });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it("lists the five stage captions in order, with the five stills", () => {
    const { container } = render(<TourHero onSignIn={vi.fn()} signingIn={false} />);
    const list = screen.getByRole("list");
    const items = within(list).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual(STAGES.map((s) => copy.tour.stages[s.id]));
    expect(container.querySelectorAll("[data-stage]")).toHaveLength(5);
  });
});
