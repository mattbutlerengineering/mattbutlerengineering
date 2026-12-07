import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import { PaperFold } from "./PaperFold";
import styles from "./PaperFold.module.css";

/**
 * jsdom applies no CSS module, so match the sheet's RTL selectors by hand and
 * return the declarations of every one that hits the root or something in it.
 */
function mirroringDeclarations(root: Element) {
  const css = readFileSync(resolve(__dirname, "PaperFold.module.css"), "utf8");
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g);
  const elements = [root, ...root.querySelectorAll("*")];
  const hits = (selector: string) => {
    const local = selector
      .trim()
      .replace(/::[\w-]+$/, "")
      .replace(/\.([a-zA-Z]\w*)/g, (_, name: string) => `.${styles[name]}`);
    return elements.some((element) => element.matches(local));
  };
  return [...rules]
    .filter(([, selectors]) =>
      selectors!.split(",").some((s) => s.includes('[dir="rtl"]') && hits(s))
    )
    .map(([, , body]) => body!.replace(/\s+/g, " ").trim());
}

const swingsMirrored = (root: Element) =>
  mirroringDeclarations(root).some((body) => /--paperfold-dir:\s*-1\s*;/.test(body));

function renderInRtl(props: Partial<React.ComponentProps<typeof PaperFold>> = {}) {
  const { container } = render(
    <div dir="rtl">
      <PaperFold start="a" end="b" {...props}>
        c
      </PaperFold>
    </div>
  );
  return container.firstElementChild!.firstElementChild!;
}

const panel = (container: HTMLElement, name: string) =>
  container.querySelector(`[data-panel="${name}"]`)!;

function renderFold(props: Partial<React.ComponentProps<typeof PaperFold>> = {}) {
  return render(
    <PaperFold start="Starters" end="Desserts" cover="Tonight's menu" {...props}>
      Mains
    </PaperFold>
  );
}

describe("PaperFold", () => {
  it("renders start, center, and end panels with their content", () => {
    const { container } = renderFold();
    expect(panel(container, "start")).toHaveTextContent("Starters");
    expect(panel(container, "center")).toHaveTextContent("Mains");
    expect(panel(container, "end")).toHaveTextContent("Desserts");
  });

  it("is open by default: content is reachable and the cover is hidden from AT", () => {
    const { container } = renderFold();
    expect(container.firstElementChild).toHaveAttribute("data-open", "true");
    expect(screen.getByText("Mains")).not.toHaveAttribute("inert");
    expect(screen.getByText("Mains")).not.toHaveAttribute("aria-hidden");
    expect(screen.getByText("Tonight's menu")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("Tonight's menu")).toHaveAttribute("inert");
  });

  it("when folded, content is inert and hidden from AT and only the cover reads", () => {
    const { container } = renderFold({ open: false });
    expect(container.firstElementChild).toHaveAttribute("data-open", "false");
    for (const text of ["Starters", "Mains", "Desserts"]) {
      expect(screen.getByText(text)).toHaveAttribute("inert");
      expect(screen.getByText(text)).toHaveAttribute("aria-hidden", "true");
    }
    expect(screen.getByText("Tonight's menu")).not.toHaveAttribute("aria-hidden");
    expect(screen.getByText("Tonight's menu")).not.toHaveAttribute("inert");
  });

  it("follows the open prop on rerender", () => {
    const { container, rerender } = renderFold({ open: false });
    rerender(
      <PaperFold start="Starters" end="Desserts" open>
        Mains
      </PaperFold>
    );
    expect(container.firstElementChild).toHaveAttribute("data-open", "true");
    expect(screen.getByText("Mains")).not.toHaveAttribute("inert");
  });

  it("defaults to size md and applies the requested size", () => {
    const { container, rerender } = renderFold();
    expect(container.firstElementChild!.className).toMatch(/sizeMd/);
    rerender(
      <PaperFold start="a" end="b" size="lg">
        c
      </PaperFold>
    );
    expect(container.firstElementChild!.className).toMatch(/sizeLg/);
  });

  it("forwards the ref, className, and native attributes to the root", () => {
    const ref = createRef<HTMLDivElement>();
    const { container } = render(
      <PaperFold ref={ref} start="a" end="b" className="custom" aria-label="Menu">
        c
      </PaperFold>
    );
    expect(ref.current).toBe(container.firstElementChild);
    expect(ref.current).toHaveClass("custom");
    expect(ref.current).toHaveAttribute("aria-label", "Menu");
  });

  it("mirrors the swing when dir=rtl is on its own root", () => {
    const { container } = renderFold({ dir: "rtl" });
    expect(swingsMirrored(container.firstElementChild!)).toBe(true);
  });

  it("mirrors the swing when dir=rtl is on an ancestor", () => {
    expect(swingsMirrored(renderInRtl())).toBe(true);
  });

  it("swaps the sides that flap origins and crease shading hang from under rtl", () => {
    expect(mirroringDeclarations(renderInRtl()).join(" ")).toMatch(
      /--paperfold-left: right; --paperfold-right: left;/
    );
  });

  it("lets dir=ltr on its own root beat an rtl ancestor: nothing is mirrored", () => {
    expect(mirroringDeclarations(renderInRtl({ dir: "ltr" }))).toEqual([]);
  });

  it("does not mirror the swing without rtl", () => {
    const { container } = renderFold();
    expect(swingsMirrored(container.firstElementChild!)).toBe(false);
  });

  it("marks reduced-motion state on the root", () => {
    const { container } = renderFold();
    expect(container.firstElementChild).toHaveAttribute("data-reduced-motion", "true");
  });
});
