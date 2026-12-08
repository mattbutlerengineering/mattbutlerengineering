import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import { PaperFold } from "./PaperFold";
import styles from "./PaperFold.module.css";

/**
 * jsdom applies no CSS module, so match the sheet's selectors by hand.
 * Returns every style rule as one entry per selector, in source order.
 */
function sheetRules() {
  const css = readFileSync(resolve(__dirname, "PaperFold.module.css"), "utf8");
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g);
  return [...rules].flatMap(([, selectors, body]) =>
    selectors!.split(",").map((selector) => ({
      selector: selector.trim(),
      body: body!.replace(/\s+/g, " ").trim(),
    }))
  );
}

function matchesSheetSelector(element: Element, selector: string) {
  const local = selector
    .replace(/::[\w-]+$/, "")
    .replace(/:global\(([^)]*)\)/g, "$1")
    .replace(/\.([a-zA-Z]\w*)/g, (_, name: string) => `.${styles[name]}`);
  return element.matches(local);
}

/**
 * The last declared value of a property on an element or its ::after. Source
 * order decides, so only use it where the competing rules have equal specificity.
 */
function declared(element: Element, property: string, pseudo: "" | "::after" = "") {
  const declaration = new RegExp(`(?:^|; )${property}: ([^;]+);`);
  return sheetRules()
    .filter(({ selector }) => (selector.match(/::[\w-]+$/)?.[0] ?? "") === pseudo)
    .filter(({ selector }) => matchesSheetSelector(element, selector))
    .map(({ body }) => declaration.exec(body)?.[1])
    .filter(Boolean)
    .at(-1);
}

const face = (fold: Element, name: string) =>
  fold.querySelector(`:scope > [data-panel="${name}"] > div`)!;

/** Custom properties inherit: the nearest element that declares one wins. */
function inherited(element: Element | null, property: string): string | undefined {
  if (!element) return undefined;
  return declared(element, property) ?? inherited(element.parentElement, property);
}

const swingsMirrored = (fold: Element) => inherited(fold, "--paperfold-dir") === "-1";

const HEBREW = "שלום";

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
    const fold = renderInRtl();
    expect(inherited(fold, "--paperfold-left")).toBe("right");
    expect(inherited(fold, "--paperfold-right")).toBe("left");
  });

  it("lets dir=ltr on its own root beat an rtl ancestor: nothing is mirrored", () => {
    const fold = renderInRtl({ dir: "ltr" });
    expect(swingsMirrored(fold)).toBe(false);
    expect(inherited(fold, "--paperfold-left")).toBe("left");
  });

  it("does not mirror the swing without rtl", () => {
    const { container } = renderFold();
    expect(swingsMirrored(container.firstElementChild!)).toBe(false);
  });

  it("does not mirror when a dir=ltr wrapper sits between it and an rtl ancestor", () => {
    render(
      <div dir="rtl">
        <div dir="ltr">
          <PaperFold start="a" end="b" data-testid="fold">
            c
          </PaperFold>
        </div>
      </div>
    );
    expect(swingsMirrored(screen.getByTestId("fold"))).toBe(false);
  });

  it("mirrors again for a dir=rtl wrapper inside a dir=ltr one", () => {
    render(
      <div dir="rtl">
        <div dir="ltr">
          <div dir="rtl">
            <PaperFold start="a" end="b" data-testid="fold">
              c
            </PaperFold>
          </div>
        </div>
      </div>
    );
    expect(swingsMirrored(screen.getByTestId("fold"))).toBe(true);
  });

  it("does not mirror dir=auto inside rtl when its content reads left to right", () => {
    expect(swingsMirrored(renderInRtl({ dir: "auto" }))).toBe(false);
  });

  it("mirrors dir=auto when its content reads right to left", () => {
    const { container } = renderFold({ dir: "auto", start: HEBREW });
    expect(swingsMirrored(container.firstElementChild!)).toBe(true);
  });

  it("rereads dir=auto when the content changes direction", () => {
    const { container, rerender } = renderFold({ dir: "auto", start: HEBREW });
    rerender(
      <PaperFold start="a" end="b" dir="auto">
        c
      </PaperFold>
    );
    expect(swingsMirrored(container.firstElementChild!)).toBe(false);
  });

  // Reading computed style here styles the flaps before the direction is known,
  // so the mount swing would start from the inherited side.
  it("reads dir=auto without forcing a style recalculation", () => {
    const computed = vi.spyOn(window, "getComputedStyle");
    renderInRtl({ dir: "auto" });
    expect(computed).not.toHaveBeenCalled();
    computed.mockRestore();
  });

  it("falls back to computed style where :dir() is unsupported", () => {
    const matches = vi.spyOn(Element.prototype, "matches").mockImplementation(() => {
      throw new SyntaxError("unknown pseudo-class");
    });
    const computed = vi
      .spyOn(window, "getComputedStyle")
      .mockReturnValue({ direction: "rtl" } as CSSStyleDeclaration);
    const { container } = renderFold({ dir: "auto" });
    matches.mockRestore();
    computed.mockRestore();
    expect(container.firstElementChild).toHaveAttribute("data-direction", "rtl");
  });

  it("drops the dir=auto reading once dir is no longer auto", () => {
    const { container, rerender } = renderFold({ dir: "auto", start: HEBREW });
    rerender(
      <PaperFold start="a" end="b" dir="ltr">
        c
      </PaperFold>
    );
    expect(container.firstElementChild).not.toHaveAttribute("data-direction");
    expect(swingsMirrored(container.firstElementChild!)).toBe(false);
  });

  it("falls back to left-to-right when no element declares a direction", () => {
    const { container } = renderFold();
    expect(inherited(container.firstElementChild!, "--paperfold-dir")).toBeUndefined();
    const css = sheetRules()
      .map(({ body }) => body)
      .join(" ");
    expect(css).not.toMatch(/var\(--paperfold-(dir|left|right)\)/);
  });

  it("hangs flap origins and crease shading from the swappable sides", () => {
    const { container } = renderFold();
    const fold = container.firstElementChild!;

    expect(declared(panel(container, "start"), "transform-origin")).toBe(
      "var(--paperfold-right, right) center"
    );
    expect(declared(panel(container, "end"), "transform-origin")).toBe(
      "var(--paperfold-left, left) center"
    );
    expect(declared(face(fold, "start"), "background", "::after")).toContain(
      "to var(--paperfold-left, left),"
    );
    expect(declared(face(fold, "end"), "background", "::after")).toContain(
      "to var(--paperfold-right, right),"
    );
  });

  it.each(["start", "center", "end"])(
    "keeps each crease on its own panel when nested in the %s panel",
    (host) => {
      const inner = (
        <PaperFold start="a" end="b" data-testid="inner">
          c
        </PaperFold>
      );
      const slot = (name: string) => (host === name ? inner : name);
      render(
        <PaperFold start={slot("start")} end={slot("end")}>
          {slot("center")}
        </PaperFold>
      );
      const crease = (name: string) =>
        declared(face(screen.getByTestId("inner"), name), "background", "::after");

      expect(crease("start")).toContain("to var(--paperfold-left, left),");
      expect(crease("center")).toMatch(/to right,/);
      expect(crease("end")).toContain("to var(--paperfold-right, right),");
    }
  );

  /** Every sheet selector that reaches a fold's own flaps, faces and backs. */
  function selectorsOnOwnParts(fold: Element) {
    const parts = fold.querySelectorAll(":scope > [data-panel], :scope > [data-panel] > div");
    return [...parts].map((part) =>
      sheetRules()
        .map(({ selector }) => selector)
        .filter((selector) => matchesSheetSelector(part, selector))
    );
  }

  function renderInner(open: boolean, wrap: (inner: React.ReactElement) => React.ReactElement) {
    const view = render(
      wrap(
        <PaperFold start="a" end="b" open={open} data-testid="inner">
          c
        </PaperFold>
      )
    );
    return { ...view, inner: screen.getByTestId("inner") };
  }

  describe.each(["start", "center", "end", "cover"])("nested in the %s slot", (host) => {
    function hostIn(outerOpen: boolean) {
      return function wrapInHost(inner: React.ReactElement) {
        const slot = (name: string) => (host === name ? inner : name);
        return (
          <PaperFold
            start={slot("start")}
            end={slot("end")}
            cover={slot("cover")}
            open={outerOpen}
            data-testid="outer"
          >
            {slot("center")}
          </PaperFold>
        );
      };
    }

    it.each([
      [true, false],
      [false, true],
    ])("ignores the host's open=%s when its own is %s", (outerOpen, innerOpen) => {
      const alone = renderInner(innerOpen, (inner) => inner);
      const expected = selectorsOnOwnParts(alone.inner);
      alone.unmount();

      const { inner } = renderInner(innerOpen, hostIn(outerOpen));
      expect(selectorsOnOwnParts(inner)).toEqual(expected);
    });

    it("ignores the host's reduced-motion class", () => {
      const alone = renderInner(true, (inner) => inner);
      alone.inner.classList.remove(styles.reduced!);
      const expected = selectorsOnOwnParts(alone.inner);
      alone.unmount();

      const { inner } = renderInner(true, hostIn(true));
      inner.classList.remove(styles.reduced!);
      expect(screen.getByTestId("outer")).toHaveClass(styles.reduced!);
      expect(selectorsOnOwnParts(inner)).toEqual(expected);
    });
  });

  it("still applies its own folded and reduced-motion rules", () => {
    const { container } = renderFold({ open: false });
    const fold = container.firstElementChild!;

    expect(declared(panel(container, "start"), "transform")).toContain("180deg");
    expect(declared(panel(container, "end"), "transform")).toContain("-180deg");
    expect(declared(face(fold, "center"), "opacity", "::after")).toBe("1");
    expect(declared(panel(container, "start"), "transition")).toBe("none !important");
    expect(declared(face(fold, "center"), "transition", "::after")).toBe("none !important");
  });

  it("marks reduced-motion state on the root", () => {
    const { container } = renderFold();
    expect(container.firstElementChild).toHaveAttribute("data-reduced-motion", "true");
  });
});
