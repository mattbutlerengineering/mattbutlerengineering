import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { FactoryFloor } from "./FactoryFloor.js";

vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Heading: ({ level, children }: { level: number; children: ReactNode }) => {
    const Tag = `h${level}` as "h2";
    return <Tag>{children}</Tag>;
  },
  Text: ({ children }: { children: ReactNode }) => <p>{children}</p>,
  Button: ({ children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
}));

const PUBLISHED_URL =
  "https://mattbutlerengineering.github.io/mattbutlerengineering/assembly-line/";

const frame = () =>
  screen.queryByTitle("Animated factory floor of this repository's pipeline runs");

describe("FactoryFloor", () => {
  it("loads and animates nothing until the reader asks", () => {
    render(<FactoryFloor />);
    expect(screen.getByRole("heading", { level: 2, name: "The factory floor" })).toBeDefined();
    expect(frame()).toBeNull();
    expect(
      screen.getByRole("button", { name: "Show the factory floor" }).getAttribute("aria-expanded")
    ).toBe("false");
  });

  it("embeds the published assembly line, sandboxed, on request", () => {
    render(<FactoryFloor />);
    fireEvent.click(screen.getByRole("button", { name: "Show the factory floor" }));

    expect(frame()?.getAttribute("src")).toBe(PUBLISHED_URL);
    expect(frame()?.getAttribute("sandbox")).toBe(
      "allow-scripts allow-same-origin allow-downloads"
    );
  });

  it("stops the animation by removing the frame", () => {
    render(<FactoryFloor />);
    fireEvent.click(screen.getByRole("button", { name: "Show the factory floor" }));
    const close = screen.getByRole("button", { name: "Close the factory floor" });
    expect(close.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(close);
    expect(frame()).toBeNull();
  });

  it("links to the full-window page whether or not the frame is open", () => {
    render(<FactoryFloor />);
    const link = screen.getByRole("link", {
      name: "Open the factory floor full screen (opens in new tab)",
    });
    expect(link.getAttribute("href")).toBe(PUBLISHED_URL);
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });
});
