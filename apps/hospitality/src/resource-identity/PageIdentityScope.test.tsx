import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { Card } from "@mattbutlerengineering/rialto";
import { PageHeader } from "../components/PageHeader.js";
import { PageIdentityScope } from "./PageIdentityScope.js";
import { ResourceChip } from "./ResourceChip.js";

describe("PageIdentityScope", () => {
  it("sets the page's slot, and none for a page that names no resource", () => {
    const { container, rerender } = render(<PageIdentityScope resource="availability" />);
    expect(container.firstElementChild?.getAttribute("data-identity")).toBe("offering-2");
    rerender(<PageIdentityScope resource={null} />);
    expect(container.firstElementChild?.getAttribute("data-identity")).toBe("none");
  });

  it("multi-resource page: the Availability overview takes Availability's color, a card of another resource keeps its own", () => {
    const { container } = render(
      <PageIdentityScope resource="availability">
        <PageHeader title="Availability" />
        <Card>Inherits the page</Card>
        <Card identity="rules-2">
          <ResourceChip resource="closure" />
          Closures
        </Card>
      </PageIdentityScope>
    );
    const scope = container.firstElementChild as HTMLElement;
    expect(scope.getAttribute("data-identity")).toBe("offering-2");
    expect(scope.querySelector('[data-resource="availability"]')).not.toBeNull();
    const inherits = scope.querySelector<HTMLElement>("div:not([data-identity-scope])");
    expect(inherits?.closest("[data-identity]")).toBe(scope);
    const own = [...scope.querySelectorAll<HTMLElement>("[data-identity]")].find(
      (el) => el.getAttribute("data-identity") === "rules-2" && el.tagName === "DIV"
    );
    expect(own?.textContent).toBe("Closures");
    expect(own?.querySelector('[data-resource="closure"]')).not.toBeNull();
  });
});
