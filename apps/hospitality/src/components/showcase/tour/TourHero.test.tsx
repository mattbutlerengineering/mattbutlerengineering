import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { TourHero } from "./TourHero.js";
import { STAGES } from "./tour-script.js";
import enUS from "../../../i18n/catalogs/en-US.json";

const copy = enUS.showcase;

describe("TourHero", () => {
  it("is the landing's #hero scene with one h1 and one Sign In button", () => {
    const { container } = render(<TourHero onSignIn={vi.fn()} signingIn={false} />);
    const hero = container.querySelector("#hero");
    expect(hero).not.toBeNull();
    expect(hero).toHaveAttribute("data-scene", "hero");
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([
      copy.scenes.hero.heading,
    ]);
    expect(screen.getAllByRole("button", { name: /sign in/i })).toHaveLength(1);
  });

  it("calls onSignIn and links on to the night at #prep", () => {
    const onSignIn = vi.fn();
    render(<TourHero onSignIn={onSignIn} signingIn={false} />);
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
    expect(onSignIn).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: copy.hero.start })).toHaveAttribute("href", "#prep");
  });

  it("lists the five stages in order, each with its caption", () => {
    render(<TourHero onSignIn={vi.fn()} signingIn={false} />);
    const items = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual(STAGES.map((s) => copy.tour.stages[s.id]));
  });
});
