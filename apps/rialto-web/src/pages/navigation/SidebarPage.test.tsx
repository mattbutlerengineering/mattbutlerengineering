import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { SidebarPage } from "./SidebarPage.js";

vi.mock("@mattbutlerengineering/rialto", () => {
  const Text = ({ children }: { children?: ReactNode }) => <span>{children}</span>;
  const DataList = () => <dl />;
  return { Text, DataList };
});

vi.mock("../components/PropsTable", () => ({
  PropsTable: () => <table />,
}));

vi.mock("../components/ComponentPageLayout", () => ({
  ComponentPageLayout: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Section: ({ title, children }: { title: string; children?: ReactNode }) => (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  ),
}));

describe("SidebarPage — headings", () => {
  // The section only points at the app's own sidebar; it holds no demo, so it must not be titled one.
  it("does not title the pointer section as a demo", () => {
    render(<SidebarPage />);
    expect(screen.queryByRole("heading", { name: /demo/i })).toBeNull();
    expect(screen.getByRole("heading", { name: "In This Showcase" })).toBeTruthy();
  });
});
