import fs from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import { Avatar, AvatarGroup } from "./Avatar";
import { PREFERS_REDUCED_MOTION, setMatchingMedia, stubMatchMedia } from "../../test/match-media";

// Full motion by default so the splitflap effect is not short-circuited; the
// reduced-motion case flips the device signal useMotionPreset() reads.
stubMatchMedia([]);

describe("Avatar", () => {
  beforeEach(() => {
    setMatchingMedia([]);
  });

  it("renders engraved initials when no src is provided", () => {
    render(<Avatar name="Ada Lovelace" />);
    expect(screen.getByText("AL")).toBeInTheDocument();
  });

  it("renders the image when src is provided", () => {
    render(<Avatar src="/a.jpg" name="Ada Lovelace" />);
    const img = screen.getByRole("img", { hidden: true });
    expect(img).toHaveAttribute("src", "/a.jpg");
  });

  it("renders a status LED with the matching aria-label", () => {
    render(<Avatar name="Ada" status="online" />);
    expect(screen.getByRole("img", { name: "online" })).toBeInTheDocument();
  });

  it("exposes role='img' on labeled initials without putting aria-label on the roleless wrapper", async () => {
    const { container } = render(<Avatar name="Ada Lovelace" />);
    expect(screen.getByRole("img", { name: "Ada Lovelace" })).toHaveTextContent("AL");
    expect(container.firstElementChild).not.toHaveAttribute("aria-label");
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();
  });

  it("keeps Avatar and StatusLED role='img' as siblings when status is set", async () => {
    const { container } = render(<Avatar name="Ada Lovelace" status="online" />);
    const avatarImg = screen.getByRole("img", { name: "Ada Lovelace" });
    const statusImg = screen.getByRole("img", { name: "online" });
    expect(avatarImg.contains(statusImg)).toBe(false);
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();
  });

  it("names image avatars via native img alt with no redundant wrapper aria-label", () => {
    const { container } = render(<Avatar src="/a.jpg" name="Ada Lovelace" />);
    expect(container.firstElementChild).not.toHaveAttribute("aria-label");
    expect(container.querySelector("img")).toHaveAttribute("alt", "Ada Lovelace");
  });

  it("exposes role='img' on labeled fallback icon and hides unlabeled fallback icon", () => {
    const { container, rerender } = render(<Avatar alt="Guest" />);
    expect(container.firstElementChild).not.toHaveAttribute("aria-label");
    expect(screen.getByRole("img", { name: "Guest" }).tagName.toLowerCase()).toBe("svg");

    rerender(<Avatar />);
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  describe("splitflap transition", () => {
    it("does not render the flap stage on initial mount", () => {
      render(<Avatar src="/a.jpg" name="A" transition="splitflap" />);
      expect(screen.queryByTestId("avatar-flap-stage")).not.toBeInTheDocument();
    });

    it("renders the flap stage when src changes with transition='splitflap'", () => {
      const { rerender } = render(<Avatar src="/a.jpg" name="A" transition="splitflap" />);
      expect(screen.queryByTestId("avatar-flap-stage")).not.toBeInTheDocument();

      rerender(<Avatar src="/b.jpg" name="A" transition="splitflap" />);
      expect(screen.getByTestId("avatar-flap-stage")).toBeInTheDocument();
    });

    it("does not render the flap stage when transition defaults to fade", () => {
      const { rerender } = render(<Avatar src="/a.jpg" name="A" />);
      rerender(<Avatar src="/b.jpg" name="A" />);
      expect(screen.queryByTestId("avatar-flap-stage")).not.toBeInTheDocument();
    });

    it("does not render the flap stage under prefers-reduced-motion", () => {
      setMatchingMedia([PREFERS_REDUCED_MOTION]);
      const { rerender } = render(<Avatar src="/a.jpg" name="A" transition="splitflap" />);
      rerender(<Avatar src="/b.jpg" name="A" transition="splitflap" />);
      expect(screen.queryByTestId("avatar-flap-stage")).not.toBeInTheDocument();
    });

    it("does not render the flap stage if src is unchanged", () => {
      const { rerender } = render(<Avatar src="/a.jpg" name="A" transition="splitflap" />);
      rerender(<Avatar src="/a.jpg" name="A" transition="splitflap" />);
      expect(screen.queryByTestId("avatar-flap-stage")).not.toBeInTheDocument();
    });
  });
});

describe("AvatarGroup", () => {
  it("gives the overflow badge an accessible name and no axe violations", async () => {
    const { container } = render(
      <AvatarGroup avatars={[{ name: "Alice" }, { name: "Bob" }, { name: "Cara" }]} max={2} />
    );

    expect(screen.getByRole("img", { name: "1 more" })).toBeInTheDocument();
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();
  });

  it("exposes role=group with an accessible name", async () => {
    const { container } = render(
      <AvatarGroup
        max={3}
        avatars={[
          { name: "Charles Leclerc" },
          { name: "Lewis Hamilton" },
          { name: "Marc Newson" },
          { name: "Adrian Newey" },
        ]}
      />
    );

    const group = screen.getByRole("group", {
      name: "Charles Leclerc, Lewis Hamilton, Marc Newson, 1 more",
    });
    expect(group).toBeInTheDocument();
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();
  });

  it("lets callers override the group accessible name", () => {
    render(
      <AvatarGroup aria-label="Race engineers" avatars={[{ name: "Alice" }, { name: "Bob" }]} />
    );
    expect(screen.getByRole("group", { name: "Race engineers" })).toBeInTheDocument();
  });

  it("packs a stretched group toward the start edge without changing stack order", () => {
    // jsdom does not apply CSS modules, so the rule under test is read from
    // the stylesheet and injected. Source order matches visual left-to-right;
    // z-index keeps the first avatar on top. flex-start packs a stretched
    // column to the inline-start edge.
    const css = fs.readFileSync(path.join(__dirname, "Avatar.module.css"), "utf8");
    const groupRule = css.match(/\.group\s*\{([^}]+)\}/)?.[1] ?? "";
    expect(groupRule).toMatch(/flex-direction:\s*row;/);
    expect(groupRule).toMatch(/justify-content:\s*flex-start/);

    const style = document.createElement("style");
    style.textContent = `.group { ${groupRule} }`;
    document.head.appendChild(style);

    const { container } = render(
      <div style={{ display: "flex", flexDirection: "column", width: "480px" }}>
        <AvatarGroup
          max={3}
          avatars={[
            { name: "Charles Leclerc" },
            { name: "Lewis Hamilton" },
            { name: "Marc Newson" },
            { name: "Adrian Newey" },
          ]}
        />
      </div>
    );

    const group = container.querySelector(".group");
    expect(group).not.toBeNull();
    const computed = getComputedStyle(group as HTMLElement);
    expect(computed.flexDirection).toBe("row");
    expect(computed.justifyContent).toBe("flex-start");

    const labels = [...(group as HTMLElement).querySelectorAll("[aria-label]")]
      .filter((el) => el !== group)
      .map((el) => el.getAttribute("aria-label"));
    expect(labels).toEqual(["Charles Leclerc", "Lewis Hamilton", "Marc Newson", "1 more"]);

    style.remove();
  });
});

describe("Avatar title tooltip", () => {
  it("defaults title to name so hovering shows the full name", () => {
    const { container } = render(<Avatar name="Max Verstappen" />);
    expect(container.firstElementChild).toHaveAttribute("title", "Max Verstappen");
  });

  it("uses explicit title override and suppresses title when empty string is passed", () => {
    const { container, rerender } = render(<Avatar name="Max Verstappen" title="Team Lead" />);
    expect(container.firstElementChild).toHaveAttribute("title", "Team Lead");

    rerender(<Avatar name="Max Verstappen" title="" />);
    expect(container.firstElementChild).not.toHaveAttribute("title");
  });

  it("omits title when neither name nor title is provided", () => {
    const { container } = render(<Avatar />);
    expect(container.firstElementChild).not.toHaveAttribute("title");
  });
});
