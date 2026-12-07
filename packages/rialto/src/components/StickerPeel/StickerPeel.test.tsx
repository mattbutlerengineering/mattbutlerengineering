import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import { StickerPeel } from "./StickerPeel";

describe("StickerPeel", () => {
  it("renders its child and adds no semantics", () => {
    const { container } = render(
      <StickerPeel>
        <img src="/s.svg" alt="Sticker" />
      </StickerPeel>
    );
    expect(screen.getByRole("img", { name: "Sticker" })).toBeInTheDocument();
    expect(container.firstElementChild).not.toHaveAttribute("role");
    expect(container.firstElementChild).not.toHaveAttribute("aria-hidden");
  });

  it("plays by default and can be held still", () => {
    const { container, rerender } = render(<StickerPeel>s</StickerPeel>);
    expect(container.firstElementChild).toHaveAttribute("data-play", "true");
    rerender(<StickerPeel play={false}>s</StickerPeel>);
    expect(container.firstElementChild).toHaveAttribute("data-play", "false");
  });

  it("marks reduced motion and forwards ref and className", () => {
    const ref = createRef<HTMLSpanElement>();
    const { container } = render(
      <StickerPeel ref={ref} className="custom">
        s
      </StickerPeel>
    );
    expect(ref.current).toBe(container.firstElementChild);
    expect(ref.current).toHaveClass("custom");
    expect(ref.current).toHaveAttribute("data-reduced-motion", "true");
  });

  it("mirrors the curled corner when dir=rtl is on its own root", () => {
    const css = readFileSync(resolve(__dirname, "StickerPeel.module.css"), "utf8");
    expect(css).toContain('.stickerPeel[dir="rtl"]::after');
  });

  it("lets an explicit dir=ltr beat an RTL ancestor", () => {
    const css = readFileSync(resolve(__dirname, "StickerPeel.module.css"), "utf8");
    const ancestorRules = css.match(/^\[dir="rtl"\] \.[^,{]+/gm) ?? [];
    expect(ancestorRules.length).toBeGreaterThan(0);
    for (const rule of ancestorRules) expect(rule).toContain(':not([dir="ltr"])');
  });
});
