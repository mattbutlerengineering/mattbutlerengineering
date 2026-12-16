import { cleanup, render, screen, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MasterOverride, OverridePanel } from "./MasterOverride";
import * as feedbackUtils from "../../utils/feedback";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("../../utils/feedback", () => ({
  playClickSound: vi.fn(),
  triggerHapticFeedback: vi.fn(),
}));

function Harness(props: { initial?: boolean }) {
  const [on, setOn] = useState(props.initial ?? false);
  return <MasterOverride label="Kill switch" on={on} onChange={setOn} />;
}

describe("MasterOverride", () => {
  describe("initial render", () => {
    it("keeps the visible cover text inside the cover button's accessible name", () => {
      render(
        <MasterOverride
          label="Kill switch"
          coverLabel="Lift to arm"
          on={false}
          onChange={() => {}}
        />
      );
      const cover = screen.getByRole("button", { name: /lift safety cover for kill switch/i });
      expect(cover.getAttribute("aria-label")).toContain("Lift to arm");
    });

    it("renders the cover as the first interactive control", () => {
      render(<Harness />);
      expect(
        screen.getByRole("button", { name: /lift safety cover for kill switch/i })
      ).toBeInTheDocument();
    });

    it("renders the switch but keeps it disabled until cover is lifted", () => {
      render(<Harness />);
      const switchEl = screen.getByRole("switch");
      expect(switchEl).toBeDisabled();
      expect(switchEl).toHaveAttribute("aria-checked", "false");
    });

    it("cover disclosure references the switch element via aria-controls", () => {
      render(<Harness />);
      const cover = screen.getByRole("button", { name: /lift safety cover/i });
      const switchEl = screen.getByRole("switch");
      expect(cover).toHaveAttribute("aria-controls", switchEl.id);
      expect(cover).toHaveAttribute("aria-expanded", "false");
    });
  });

  describe("two-stage interaction", () => {
    it("lifts the cover on click and enables the switch", async () => {
      const user = userEvent.setup();
      render(<Harness />);
      const cover = screen.getByRole("button", { name: /lift safety cover/i });
      await user.click(cover);

      expect(cover).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByRole("switch")).not.toBeDisabled();
    });

    it("moves focus to the switch once the cover is lifted", async () => {
      const user = userEvent.setup();
      render(<Harness />);
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      expect(screen.getByRole("switch")).toHaveFocus();
    });

    it("flips the switch and fires onChange only after the cover is open", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<MasterOverride label="Kill" on={false} onChange={onChange} />);

      // Switch is disabled — click should do nothing
      const switchEl = screen.getByRole("switch");
      await user.click(switchEl);
      expect(onChange).not.toHaveBeenCalled();

      // Open cover, then click switch
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      await user.click(screen.getByRole("switch"));
      expect(onChange).toHaveBeenCalledWith(true);
    });

    it("closes the cover on second click and returns focus to it", async () => {
      const user = userEvent.setup();
      render(<Harness />);
      const cover = screen.getByRole("button", { name: /lift safety cover/i });
      await user.click(cover);
      await user.click(screen.getByRole("button", { name: /close safety cover for kill switch/i }));

      expect(screen.getByRole("switch")).toBeDisabled();
      expect(screen.getByRole("button", { name: /lift safety cover/i })).toHaveFocus();
    });
  });

  describe("disabled", () => {
    it("does not open when the whole component is disabled", async () => {
      const user = userEvent.setup();
      render(<MasterOverride label="Kill" on={false} onChange={vi.fn()} disabled />);
      const cover = screen.getByRole("button", { name: /lift safety cover/i });
      await user.click(cover);
      expect(cover).toHaveAttribute("aria-expanded", "false");
    });
  });

  describe("accessibility", () => {
    it("exposes the label as the switch's accessible name", () => {
      render(<Harness />);
      expect(screen.getByRole("switch")).toHaveAccessibleName("Kill switch");
    });

    it("associates description via aria-describedby", () => {
      render(
        <MasterOverride label="Kill" on={false} onChange={vi.fn()} description="Halts production" />
      );
      expect(screen.getByRole("switch")).toHaveAccessibleDescription("Halts production");
    });

    it("provides a polite live region announcing current state", () => {
      render(<Harness />);
      const liveRegion = screen.getByRole("status");
      expect(liveRegion).toHaveAttribute("aria-live", "polite");
      expect(liveRegion).toHaveTextContent(/safety cover closed/i);
      expect(liveRegion).toHaveTextContent(/standby/i);
    });
  });

  describe("prop scaffolding", () => {
    it("accepts requireHold and labelTransition without crashing", () => {
      const { container } = render(
        <MasterOverride
          label="Test"
          on={false}
          onChange={() => {}}
          requireHold={500}
          labelTransition="fade"
          labelLength={8}
        />
      );
      expect(container.firstChild).toBeTruthy();
    });
  });

  describe("requireHold", () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("does not engage on a single click (no hold)", async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const onChange = vi.fn();
      render(<MasterOverride label="Primary" on={false} onChange={onChange} requireHold />);
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      await user.click(screen.getByRole("switch"));
      expect(onChange).not.toHaveBeenCalled();
    });

    it("disengages on a single click — asymmetric (on → off is instant)", async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const onChange = vi.fn();
      render(<MasterOverride label="Primary" on={true} onChange={onChange} requireHold />);
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      await user.click(screen.getByRole("switch"));
      expect(onChange).toHaveBeenCalledWith(false);
    });

    it("engages after holding the switch for the default 1000ms threshold", async () => {
      const onChange = vi.fn();
      render(<MasterOverride label="Primary" on={false} onChange={onChange} requireHold />);

      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));

      const switchEl = screen.getByRole("switch");
      fireEvent.pointerDown(switchEl);
      expect(onChange).not.toHaveBeenCalled();

      await act(async () => {
        vi.advanceTimersByTime(1000);
      });

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith(true);
    });

    it("engages when Enter is held past threshold", async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const onChange = vi.fn();
      render(<MasterOverride label="Primary" on={false} onChange={onChange} requireHold />);
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      const switchEl = screen.getByRole("switch");
      switchEl.focus();
      fireEvent.keyDown(switchEl, { key: "Enter" });
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(onChange).toHaveBeenCalledWith(true);
    });

    it("engages when Space is held past threshold", async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const onChange = vi.fn();
      render(<MasterOverride label="Primary" on={false} onChange={onChange} requireHold />);
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      const switchEl = screen.getByRole("switch");
      switchEl.focus();
      fireEvent.keyDown(switchEl, { key: " " });
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(onChange).toHaveBeenCalledWith(true);
    });

    it("ignores key-repeat events (does not reset the hold timer)", async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const onChange = vi.fn();
      render(<MasterOverride label="Primary" on={false} onChange={onChange} requireHold />);
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      const switchEl = screen.getByRole("switch");
      switchEl.focus();
      fireEvent.keyDown(switchEl, { key: "Enter" });
      await act(async () => {
        vi.advanceTimersByTime(500);
      });
      // Simulate OS key-repeat firing a second keydown midway
      fireEvent.keyDown(switchEl, { key: "Enter", repeat: true });
      await act(async () => {
        vi.advanceTimersByTime(500);
      });
      // Total elapsed = 1000ms; if repeat had reset, threshold would not have fired
      expect(onChange).toHaveBeenCalledWith(true);
    });

    it("cancels when pointer is released before threshold", async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const onChange = vi.fn();
      render(<MasterOverride label="Primary" on={false} onChange={onChange} requireHold />);
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      const switchEl = screen.getByRole("switch");
      fireEvent.pointerDown(switchEl);
      await act(async () => {
        vi.advanceTimersByTime(500);
      });
      fireEvent.pointerUp(switchEl);
      await act(async () => {
        vi.advanceTimersByTime(2000);
      });
      expect(onChange).not.toHaveBeenCalled();
    });

    it("cancels when pointer leaves the switch before threshold", async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const onChange = vi.fn();
      render(<MasterOverride label="Primary" on={false} onChange={onChange} requireHold />);
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      const switchEl = screen.getByRole("switch");
      fireEvent.pointerDown(switchEl);
      await act(async () => {
        vi.advanceTimersByTime(400);
      });
      fireEvent.pointerLeave(switchEl);
      await act(async () => {
        vi.advanceTimersByTime(2000);
      });
      expect(onChange).not.toHaveBeenCalled();
    });

    it("cancels when key is released before threshold", async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const onChange = vi.fn();
      render(<MasterOverride label="Primary" on={false} onChange={onChange} requireHold />);
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      const switchEl = screen.getByRole("switch");
      switchEl.focus();
      fireEvent.keyDown(switchEl, { key: "Enter" });
      await act(async () => {
        vi.advanceTimersByTime(300);
      });
      fireEvent.keyUp(switchEl, { key: "Enter" });
      await act(async () => {
        vi.advanceTimersByTime(2000);
      });
      expect(onChange).not.toHaveBeenCalled();
    });

    it("cancels when pointer is released outside the element (document pointerup)", async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const onChange = vi.fn();
      render(<MasterOverride label="Primary" on={false} onChange={onChange} requireHold />);
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      const switchEl = screen.getByRole("switch");
      fireEvent.pointerDown(switchEl);
      await act(async () => {
        vi.advanceTimersByTime(300);
      });
      // Release somewhere other than the switch
      fireEvent.pointerUp(document.body);
      await act(async () => {
        vi.advanceTimersByTime(2000);
      });
      expect(onChange).not.toHaveBeenCalled();
    });

    it("clamps requireHold below 250ms to 250ms", async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const onChange = vi.fn();
      render(<MasterOverride label="Primary" on={false} onChange={onChange} requireHold={100} />);
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      const switchEl = screen.getByRole("switch");
      fireEvent.pointerDown(switchEl);
      // At 100ms (requested) — should NOT have fired yet
      await act(async () => {
        vi.advanceTimersByTime(100);
      });
      expect(onChange).not.toHaveBeenCalled();
      // At 250ms (clamp minimum) — should fire
      await act(async () => {
        vi.advanceTimersByTime(150);
      });
      expect(onChange).toHaveBeenCalledWith(true);
    });

    it("clamps requireHold above 5000ms to 5000ms", async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const onChange = vi.fn();
      render(<MasterOverride label="Primary" on={false} onChange={onChange} requireHold={10000} />);
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      const switchEl = screen.getByRole("switch");
      fireEvent.pointerDown(switchEl);
      // At 5000ms (clamp ceiling) — should fire
      await act(async () => {
        vi.advanceTimersByTime(5000);
      });
      expect(onChange).toHaveBeenCalledWith(true);
    });

    it("announces 'Hold to arm' when hold begins", async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<MasterOverride label="Primary" on={false} onChange={() => {}} requireHold />);
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      fireEvent.pointerDown(screen.getByRole("switch"));
      const live = screen.getByRole("status");
      expect(live.textContent).toMatch(/hold to arm primary/i);
    });

    it("announces 'Arming cancelled' on early release", async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<MasterOverride label="Primary" on={false} onChange={() => {}} requireHold />);
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      const switchEl = screen.getByRole("switch");
      fireEvent.pointerDown(switchEl);
      await act(async () => {
        vi.advanceTimersByTime(200);
      });
      fireEvent.pointerUp(switchEl);
      expect(screen.getByRole("status").textContent).toMatch(/arming cancelled/i);
    });

    it("announces '<label> engaged' on successful engagement", async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      // Use a non-reactive onChange so `on` stays false — the announcement fires
      // and is not immediately cleared by the armed/on-change clear effect.
      const onChange = vi.fn();
      render(<MasterOverride label="Primary" on={false} onChange={onChange} requireHold />);
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      fireEvent.pointerDown(screen.getByRole("switch"));
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(screen.getByRole("status").textContent).toMatch(/primary engaged/i);
      expect(onChange).toHaveBeenCalledWith(true);
    });

    it("renders the progress ring element inside the switch track while holding", async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const { container } = render(
        <MasterOverride label="Primary" on={false} onChange={() => {}} requireHold />
      );
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      const wrapper = container.firstChild as HTMLElement;
      expect(wrapper.className).not.toMatch(/holding/);
      fireEvent.pointerDown(screen.getByRole("switch"));
      expect(wrapper.className).toMatch(/holding/);
    });

    it("clears hold announcement when switch state changes after engagement", async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const Harness = () => {
        const [on, setOn] = useState(false);
        return <MasterOverride label="Primary" on={on} onChange={setOn} requireHold />;
      };
      render(<Harness />);
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      fireEvent.pointerDown(screen.getByRole("switch"));
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      // After engagement, the live region briefly says "Primary engaged"…
      // (may already be cleared by React flush order, so we allow either value)
      // The load-bearing assertion is after closing the cover:
      await user.click(screen.getByRole("button", { name: /close safety cover/i }));
      // Once armed changes, the effect clears holdAnnouncement.
      expect(screen.getByRole("status").textContent).not.toMatch(/primary engaged/i);
    });

    it("clears the 'engaged' announcement when on transitions true (on-mismatch path)", async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const Harness = () => {
        const [on, setOn] = useState(false);
        return <MasterOverride label="Primary" on={on} onChange={setOn} requireHold />;
      };
      render(<Harness />);
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      fireEvent.pointerDown(screen.getByRole("switch"));
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      // At this point: hold completed → setOn(true) fired → parent re-rendered
      // with on=true. The snapshot holds on=false, so the mismatch should
      // cause the live region to fall back to statusMessage (NOT "Primary engaged").
      // armed is still true (cover still open), so armed alone does NOT trigger
      // the clear — this isolates the on-mismatch path.
      expect(screen.getByRole("status").textContent).not.toMatch(/primary engaged/i);
      // The fallback statusMessage should now reflect on=true — it mentions
      // ENGAGED (via activeLabel default) and that the cover is open.
      expect(screen.getByRole("status").textContent).toMatch(/cover open/i);
    });

    it("still engages at threshold when prefers-reduced-motion is true (default in tests)", async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const onChange = vi.fn();
      render(<MasterOverride label="Primary" on={false} onChange={onChange} requireHold />);
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      fireEvent.pointerDown(screen.getByRole("switch"));
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(onChange).toHaveBeenCalledWith(true);
    });

    it("does not leak the hold timer when unmounted mid-hold", async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const onChange = vi.fn();
      const { unmount } = render(
        <MasterOverride label="Primary" on={false} onChange={onChange} requireHold />
      );
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      fireEvent.pointerDown(screen.getByRole("switch"));
      await act(async () => {
        vi.advanceTimersByTime(400);
      });
      unmount();
      await act(async () => {
        vi.advanceTimersByTime(2000);
      });
      expect(onChange).not.toHaveBeenCalled();
    });
  });

  describe("labelTransition", () => {
    it("renders the crossfade labels by default (fade mode)", () => {
      render(<MasterOverride label="Kill" on={false} onChange={() => {}} />);
      expect(screen.getByText("STANDBY")).toBeInTheDocument();
      expect(screen.getByText("ENGAGED")).toBeInTheDocument();
    });

    it("renders a single SplitFlap when splitflap mode", () => {
      const { container } = render(
        <MasterOverride label="Kill" on={false} onChange={() => {}} labelTransition="splitflap" />
      );
      // SplitFlap's root element has a className containing "board".
      const board = container.querySelector('[class*="board"]');
      expect(board).toBeTruthy();
      // The crossfade label spans (labelOn / labelOff) must not be rendered.
      expect(container.querySelector('[class*="labelOn"]')).not.toBeInTheDocument();
      expect(container.querySelector('[class*="labelOff"]')).not.toBeInTheDocument();
    });

    it("updates the SplitFlap content when the switch toggles", async () => {
      const user = userEvent.setup();
      const Harness = () => {
        const [on, setOn] = useState(false);
        return <MasterOverride label="Kill" on={on} onChange={setOn} labelTransition="splitflap" />;
      };
      const { container } = render(<Harness />);
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      await user.click(screen.getByRole("switch"));
      // SplitFlap renders a hidden srOnly mirror reflecting the target value.
      const srMirror = container.querySelector('[class*="srOnly"]');
      expect(srMirror?.textContent).toMatch(/ENGAGED/);
    });

    // Below about 7px the flap cells cannot be read, so the plain label takes over (#12610).
    it.each([
      ["sm", 7],
      ["md", 10],
      ["lg", 14],
    ] as const)("keeps the flaps at %s up to %i cells, then fades", (size, max) => {
      const board = (cells: number) =>
        render(
          <MasterOverride
            size={size}
            label="Kill"
            on={false}
            onChange={() => {}}
            labelTransition="splitflap"
            labelLength={cells}
          />
        ).container.querySelector('[class*="splitFlapLabel"]');
      expect(board(max)).toBeInTheDocument();
      cleanup();
      expect(board(max + 1)).not.toBeInTheDocument();
      expect(screen.getByText("STANDBY")).toBeInTheDocument();
    });

    it("uses labelLength when provided", () => {
      const { container } = render(
        <MasterOverride
          label="Kill"
          on={false}
          onChange={() => {}}
          labelTransition="splitflap"
          labelLength={10}
        />
      );
      const cells = container.querySelectorAll('[class*="board"] > [class*="cell"]');
      expect(cells.length).toBe(10);
    });

    it("derives length from max(idleLabel, activeLabel) when labelLength not provided", () => {
      const { container } = render(
        <MasterOverride
          label="Kill"
          on={false}
          onChange={() => {}}
          idleLabel="OFF"
          activeLabel="RUNNING"
          labelTransition="splitflap"
        />
      );
      const cells = container.querySelectorAll('[class*="board"] > [class*="cell"]');
      expect(cells.length).toBe(7); // length of "RUNNING"
    });
  });

  describe("LED telltale", () => {
    it("renders the LED indicator", () => {
      const { container } = render(<Harness />);
      const led = container.querySelector('[class*="led"]');
      expect(led).toBeInTheDocument();
    });

    it("updates LED variant based on state", async () => {
      const user = userEvent.setup();
      const { container, rerender } = render(
        <MasterOverride label="Kill" on={false} onChange={() => {}} />
      );

      const getLed = () => container.querySelector('[class*="led"]');

      // Default: idle (off variant)
      expect(getLed()?.className).toMatch(/off/);

      // Armed: warning + pulse
      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      expect(getLed()?.className).toMatch(/warning/);
      expect(getLed()?.className).toMatch(/pulse/);

      // Engaged: danger (no pulse)
      rerender(<MasterOverride label="Kill" on={true} onChange={() => {}} />);
      expect(getLed()?.className).toMatch(/danger/);
      expect(getLed()?.className).not.toMatch(/pulse/);
    });
  });

  describe("cover and button construction", () => {
    const css = readFileSync(resolve(__dirname, "MasterOverride.module.css"), "utf8");
    const rule = (selector: string) =>
      css.match(new RegExp(`(?:^|\\n)\\${selector} \\{([^}]*)\\}`))?.[1] ?? "";

    // WebKit flattens a button's children, so the 3D box cannot live inside it.
    it("builds the cover as a solid lid around the button, not inside it", () => {
      const { container } = render(<Harness />);
      const cover = screen.getByRole("button", { name: /lift safety cover/i });
      const lid = container.querySelector('[class*="coverLid"]');
      expect(lid).toContainElement(cover);
      expect(cover).toBeEmptyDOMElement();
      for (const part of ["coverFace", "coverUnder", "coverLip", "coverSide"]) {
        const el = lid?.querySelector(`[class*="${part}"]`);
        expect(el, part).toHaveAttribute("aria-hidden", "true");
      }
    });

    it("keeps the label below the bezel, with headroom above for the open cover", () => {
      render(<Harness />);
      const label = screen.getByText("Kill switch");
      const cover = screen.getByRole("button", { name: /lift safety cover/i });
      expect(cover.compareDocumentPosition(label)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(rule(".bezel")).toContain("margin-block-start: calc(var(--mo-bezel-height) *");
    });

    // A square-cut wall is edge-on from the front; a splayed one can be seen.
    it("splays the side walls toward the viewer", () => {
      expect(css).toContain("rotateY(-45deg)");
      expect(css).toContain("rotateY(45deg)");
    });

    it("renders a hinge and a shadow cast by the cover, both decorative", () => {
      const { container } = render(<Harness />);
      for (const part of ["hinge", "coverShadow"]) {
        const el = container.querySelector(`[class*="${part}"]`);
        expect(el, part).toHaveAttribute("aria-hidden", "true");
      }
    });

    it("puts the hold ring and the button cap in the same well", () => {
      const { container } = render(<Harness />);
      const well = container.querySelector('[class*="buttonWell"]');
      expect(well?.querySelector('[class*="progressRing"]')).toBeInTheDocument();
      expect(well?.querySelector('[class*="buttonCap"]')).toBeInTheDocument();
    });

    // jsdom has no layout: a circular mask on a non-square box hid the ring's sides.
    // The pressed cap's skirt reaches into the ring's band, so the ring has to sit on top.
    it("paints the hold ring above the button cap", () => {
      expect(rule(".progressRing")).toContain("z-index: 1");
    });

    // Motion already sinks the cap while holding or engaged; :active must not add to it.
    it("does not sink the cap twice when a pointer holds it", () => {
      expect(css).toMatch(
        /\.holding \.switchBody:active \.buttonCap,\s*\.engaged \.switchBody:active \.buttonCap \{\s*translate: none;/
      );
    });

    it("keeps the ring circle inside a square well so no part is masked away", () => {
      expect(rule(".buttonWell")).toContain("width: var(--mo-button-size)");
      expect(rule(".buttonWell")).toContain("height: var(--mo-button-size)");
      expect(rule(".progressRing")).toContain("inset: 0;");
      expect(rule(".progressRing")).toContain("mask: radial-gradient(\n    circle closest-side");
    });

    it("tells the split-flap label how many cells must fit the bezel", () => {
      const { container } = render(
        <MasterOverride label="Kill" on={false} onChange={() => {}} labelTransition="splitflap" />
      );
      const label = container.querySelector<HTMLElement>('[class*="splitFlapLabel"]');
      expect(label?.style.getPropertyValue("--mo-flap-length")).toBe("7");
    });
  });

  describe("feedback", () => {
    it("calls feedback utilities when engaged via click", async () => {
      const user = userEvent.setup();
      const playSpy = vi.spyOn(feedbackUtils, "playClickSound");
      const hapticSpy = vi.spyOn(feedbackUtils, "triggerHapticFeedback");

      render(<MasterOverride label="Kill" on={false} onChange={() => {}} feedback="both" />);

      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      await user.click(screen.getByRole("switch"));

      expect(playSpy).toHaveBeenCalled();
      expect(hapticSpy).toHaveBeenCalled();
    });

    it("calls feedback utilities when engaged via hold", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const playSpy = vi.spyOn(feedbackUtils, "playClickSound");

      render(
        <MasterOverride label="Kill" on={false} onChange={() => {}} requireHold feedback="click" />
      );

      await user.click(screen.getByRole("button", { name: /lift safety cover/i }));
      const switchEl = screen.getByRole("switch");
      fireEvent.pointerDown(switchEl);

      await act(async () => {
        vi.advanceTimersByTime(1000);
      });

      expect(playSpy).toHaveBeenCalled();
      vi.useRealTimers();
    });
  });

  describe("autoReclose", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("automatically closes the cover after engagement", async () => {
      const onChange = vi.fn();
      const { rerender } = render(
        <MasterOverride label="Kill" on={false} onChange={onChange} autoReclose />
      );

      const cover = screen.getByRole("button", { name: /lift safety cover/i });
      fireEvent.click(cover);
      expect(cover).toHaveAttribute("aria-expanded", "true");

      // Transition to ON
      rerender(<MasterOverride label="Kill" on={true} onChange={onChange} autoReclose />);

      // Wait for autoRecloseMs (default 800)
      act(() => {
        vi.advanceTimersByTime(800);
      });

      expect(cover).toHaveAttribute("aria-expanded", "false");
    });
  });

  describe("OverridePanel", () => {
    it("renders children in a rack", () => {
      render(
        <OverridePanel title="Console">
          <MasterOverride label="Switch 1" on={false} onChange={() => {}} />
          <MasterOverride label="Switch 2" on={false} onChange={() => {}} />
        </OverridePanel>
      );
      expect(screen.getByText("Console")).toBeInTheDocument();
      // Use getByRole to be more specific and avoid multiple label matches
      expect(
        screen.getByRole("button", { name: /lift safety cover for switch 1/i })
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /lift safety cover for switch 2/i })
      ).toBeInTheDocument();
    });
  });
});
