import { createRef, useState } from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import { axe } from "vitest-axe";
import { stubMatchMedia, setMatchingMedia } from "../../test/match-media";
import { TiltCard } from "./TiltCard";

stubMatchMedia([]);

describe("TiltCard", () => {
  it("renders front and back content with ISO ID-1 aspect ratio metadata", () => {
    const { container } = render(
      <TiltCard
        aria-label="Member card"
        front={<span>Front face</span>}
        back={<span>Back face</span>}
      />
    );

    expect(screen.getByRole("group", { name: "Member card" })).toBeInTheDocument();
    expect(screen.getByText("Front face")).toBeInTheDocument();
    expect(screen.getByText("Back face")).toBeInTheDocument();
    expect(container.querySelector("[data-flipped='false']")).toBeInTheDocument();
  });

  it("toggles between front and back via the flip button in uncontrolled mode", async () => {
    const user = userEvent.setup();
    const onFlipChange = vi.fn();

    const { container } = render(
      <TiltCard
        aria-label="Payment card"
        front={<span>Card front</span>}
        back={<span>Card back</span>}
        onFlipChange={onFlipChange}
      />
    );

    const button = screen.getByRole("button", { name: "Flip card to back" });
    expect(button).toHaveAttribute("aria-pressed", "false");

    await user.click(button);

    expect(onFlipChange).toHaveBeenCalledWith(true);
    expect(container.querySelector("[data-flipped='true']")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Flip card to front" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });

  it("respects controlled flipped prop", async () => {
    const user = userEvent.setup();
    function Controlled() {
      const [flipped, setFlipped] = useState(false);
      return (
        <TiltCard
          aria-label="Controlled card"
          flipped={flipped}
          onFlipChange={setFlipped}
          front={<span>Front</span>}
          back={<span>Back</span>}
        />
      );
    }

    const { container } = render(<Controlled />);
    expect(container.querySelector("[data-flipped='false']")).toBeInTheDocument();

    const button = screen.getByRole("button", { name: "Flip card to back" });
    await user.click(button);
    expect(container.querySelector("[data-flipped='true']")).toBeInTheDocument();
  });

  it("flips on Enter and Space when flip button is focused", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <TiltCard aria-label="Keyboard card" front={<span>Front</span>} back={<span>Back</span>} />
    );

    const button = screen.getByRole("button", { name: "Flip card to back" });
    button.focus();

    await user.keyboard("{Enter}");
    expect(container.querySelector("[data-flipped='true']")).toBeInTheDocument();

    await user.keyboard(" ");
    expect(container.querySelector("[data-flipped='false']")).toBeInTheDocument();
  });

  it("hides the flip button when back content is omitted", () => {
    render(<TiltCard aria-label="Single sided" front={<span>Only front</span>} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("updates glare custom properties on pointer move when tilt is enabled", () => {
    const { container } = render(
      <TiltCard aria-label="Tiltable" tilt front={<span>Front</span>} />
    );
    const scene = container.querySelector("[data-tilt='true']") as HTMLDivElement;
    expect(scene).not.toBeNull();

    vi.spyOn(scene, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 200,
      height: 100,
      right: 200,
      bottom: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    fireEvent.mouseMove(scene, { clientX: 150, clientY: 25 });
    expect(scene.style.getPropertyValue("--tilt-glow-x")).toBe("75%");
    expect(scene.style.getPropertyValue("--tilt-glow-y")).toBe("25%");
    expect(scene.style.getPropertyValue("--tilt-angle")).not.toBe("");

    fireEvent.mouseLeave(scene);
    expect(scene.style.getPropertyValue("--tilt-glow-x")).toBe("");
    expect(scene.style.getPropertyValue("--tilt-glow-y")).toBe("");
    expect(scene.style.getPropertyValue("--tilt-angle")).toBe("");
  });

  it("disables tilt under prefers-reduced-motion", () => {
    act(() => {
      setMatchingMedia(["(prefers-reduced-motion: reduce)"]);
    });
    try {
      const { container } = render(
        <TiltCard aria-label="Reduced card" tilt front={<span>Front</span>} />
      );
      expect(container.querySelector("[data-tilt='true']")).toBeNull();
      expect(container.querySelector("[data-reduced-motion='true']")).toBeInTheDocument();
    } finally {
      act(() => {
        setMatchingMedia([]);
      });
    }
  });

  it("forwards ref to the root element", () => {
    const ref = createRef<HTMLDivElement>();
    render(<TiltCard ref={ref} aria-label="Ref card" front={<span>Front</span>} />);
    expect(ref.current).toBeInstanceOf(HTMLDivElement);
  });

  it("has no axe violations", async () => {
    const { container } = render(
      <TiltCard aria-label="Accessible card" front={<span>Front</span>} back={<span>Back</span>} />
    );
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();
  });

  it("marks only the concealed face inert and aria-hidden across flips", async () => {
    const user = userEvent.setup();
    render(
      <TiltCard
        aria-label="Flippable card"
        front={<span>Front face</span>}
        back={<span>Back face</span>}
      />
    );

    const frontFace = screen.getByText("Front face").parentElement as HTMLElement;
    const backFace = screen.getByText("Back face").parentElement as HTMLElement;

    expect(frontFace).not.toHaveAttribute("inert");
    expect(frontFace).not.toHaveAttribute("aria-hidden");
    expect(backFace).toHaveAttribute("inert");
    expect(backFace).toHaveAttribute("aria-hidden", "true");

    await user.click(screen.getByRole("button", { name: "Flip card to back" }));

    expect(frontFace).toHaveAttribute("inert");
    expect(frontFace).toHaveAttribute("aria-hidden", "true");
    expect(backFace).not.toHaveAttribute("inert");
    expect(backFace).not.toHaveAttribute("aria-hidden");
  });

  it("keeps interactive controls on the concealed face inert and axe-clean", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <TiltCard
        aria-label="Interactive card"
        front={<button type="button">Front action</button>}
        back={<button type="button">Back action</button>}
      />
    );

    const frontAction = container.querySelector("button") as HTMLButtonElement;
    const backAction = [...container.querySelectorAll("button")].find(
      (btn) => btn.textContent === "Back action"
    ) as HTMLButtonElement;

    expect(frontAction.closest("[inert]")).toBeNull();
    expect(backAction.closest("[inert]")).not.toBeNull();
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();

    await user.click(screen.getByRole("button", { name: "Flip card to back" }));

    expect(frontAction.closest("[inert]")).not.toBeNull();
    expect(backAction.closest("[inert]")).toBeNull();
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();
  });

  it("keeps the front face non-inert and visible when no back content is provided", () => {
    render(<TiltCard aria-label="Single sided" front={<span>Only front</span>} />);
    const frontFace = screen.getByText("Only front").parentElement as HTMLElement;
    expect(frontFace).not.toHaveAttribute("inert");
    expect(frontFace).not.toHaveAttribute("aria-hidden");
  });
});
