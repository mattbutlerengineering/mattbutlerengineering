import { act, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mount } from "./mount.js";

describe("the navigation remote's mount", () => {
  it("renders the navigation into the element, and re-renders it in place", async () => {
    const element = document.body.appendChild(document.createElement("div"));
    const nav = mount(element);

    await act(async () => nav.render({ currentApp: "marketing", currentPath: "/" }));
    const rendered = screen.getByRole("navigation");
    expect(element).toContainElement(rendered);

    await act(async () => nav.render({ currentApp: "gen", currentPath: "/gen/" }));
    expect(screen.getByRole("navigation")).toBe(rendered);
  });
});
