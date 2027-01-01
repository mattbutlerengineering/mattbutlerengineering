import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import { Search, X } from "lucide-react";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { Input } from "../Input/Input";
import { Select } from "../Select/Select";
import { InputGroup } from "./InputGroup";

const moduleCss = readFileSync(resolve(__dirname, "InputGroup.module.css"), "utf8");

describe("InputGroup", () => {
  describe("rendering", () => {
    it("renders children", () => {
      render(
        <InputGroup>
          <input type="text" placeholder="Search..." />
        </InputGroup>
      );
      expect(screen.getByPlaceholderText("Search...")).toBeInTheDocument();
    });

    it("renders multiple children", () => {
      render(
        <InputGroup>
          <input type="text" placeholder="URL" />
          <button type="button">Go</button>
        </InputGroup>
      );
      expect(screen.getByPlaceholderText("URL")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Go" })).toBeInTheDocument();
    });

    it("renders with role=group", () => {
      render(
        <InputGroup aria-label="Search group">
          <input type="text" />
        </InputGroup>
      );
      expect(screen.getByRole("group", { name: "Search group" })).toBeInTheDocument();
    });

    it("applies group CSS class", () => {
      const { container } = render(
        <InputGroup>
          <input type="text" />
        </InputGroup>
      );
      expect(container.firstElementChild?.className).toMatch(/group/);
    });

    it("forwards custom className", () => {
      const { container } = render(
        <InputGroup className="my-group">
          <input type="text" />
        </InputGroup>
      );
      expect(container.firstElementChild?.className).toMatch(/my-group/);
    });
  });

  describe("joined-control surface contract (ADR-073)", () => {
    it("marks Input, Select, Button variants, and IconButton without marking in-field icon buttons", () => {
      render(
        <InputGroup aria-label="Filter">
          <Select
            aria-label="Unit"
            options={[{ value: "kg", label: "kg" }]}
            value="kg"
            onChange={() => undefined}
          />
          <Input
            aria-label="Amount"
            endIcon={
              <button type="button" aria-label="Clear amount">
                <X size={14} />
              </button>
            }
          />
          <Button variant="primary">Apply</Button>
          <Button variant="secondary">Reset</Button>
          <Button variant="ghost">More</Button>
          <IconButton icon={<Search size={14} />} aria-label="Search" variant="secondary" />
        </InputGroup>
      );

      expect(screen.getByRole("combobox", { name: "Unit" })).toHaveAttribute(
        "data-rialto-group-control",
        "select"
      );
      expect(screen.getByRole("textbox", { name: "Amount" })).toHaveAttribute(
        "data-rialto-group-control",
        "input"
      );
      expect(screen.getByRole("button", { name: "Clear amount" })).not.toHaveAttribute(
        "data-rialto-group-control"
      );
      expect(screen.getByRole("button", { name: "Apply" })).toHaveAttribute(
        "data-rialto-group-control",
        "button"
      );
      expect(screen.getByRole("button", { name: "Reset" })).toHaveAttribute(
        "data-rialto-group-control",
        "button"
      );
      expect(screen.getByRole("button", { name: "More" })).toHaveAttribute(
        "data-rialto-group-control",
        "button-ghost"
      );
      expect(screen.getByRole("button", { name: "Search" })).toHaveAttribute(
        "data-rialto-group-control",
        "button"
      );
    });

    it("strips and restores radii on marked control surfaces using logical properties", () => {
      expect(moduleCss).toContain(".group > * :global([data-rialto-group-control])");
      expect(moduleCss).toContain("border-radius: 0;");
      expect(moduleCss).toContain("border-start-start-radius: var(--rialto-radius-default);");
      expect(moduleCss).toContain("border-end-start-radius: var(--rialto-radius-default);");
      expect(moduleCss).toContain("border-start-end-radius: var(--rialto-radius-default);");
      expect(moduleCss).toContain("border-end-end-radius: var(--rialto-radius-default);");
    });

    it("stretches nested controls through wrappers to fill row height", () => {
      expect(moduleCss).toMatch(
        /\.group > \* :global\(\[data-rialto-group-control\]\)\s*\{[^}]*block-size:\s*100%;/
      );
      expect(moduleCss).toMatch(
        /\.group > :global\(\[data-rialto-group-control\]\)\s*\{[^}]*block-size:\s*auto;/
      );
    });

    it("suppresses resting shadows, encloses ghost buttons, stabilizes press, and layers seams", () => {
      expect(moduleCss).toContain('.group :global([data-rialto-group-control="select"])');
      expect(moduleCss).toContain('.group :global([data-rialto-group-control^="button"])');
      expect(moduleCss).toContain("box-shadow: none;");
      expect(moduleCss).toContain("outline: var(--rialto-focus-ring-width) solid transparent;");
      expect(moduleCss).toContain("box-shadow: var(--rialto-shadow-focus);");
      expect(moduleCss).toMatch(
        /:global\(\[data-rialto-group-control="button-ghost"\]\)\s*\{[^}]*border-color:\s*var\(--rialto-border\);/
      );
      expect(moduleCss).toMatch(
        /:global\(\[data-rialto-group-control\^="button"\]\):active\s*\{[^}]*transform:\s*none;/
      );
      expect(moduleCss).toMatch(
        /\.group > \*:has\(\[aria-invalid="true"\]\)\s*\{\s*z-index:\s*var\(--rialto-z-local\);/
      );
      expect(moduleCss).toMatch(
        /\.group > \*:hover\s*\{\s*z-index:\s*calc\(var\(--rialto-z-local\) \+ 1\);/
      );
      expect(moduleCss).toMatch(
        /\.group > \*:focus-within,\s*\.group > \*:has\(\[data-open="true"\]\)\s*\{\s*z-index:\s*calc\(var\(--rialto-z-local\) \+ 2\);/
      );
    });
  });

  describe("ref forwarding", () => {
    it("forwards ref to the wrapper div", () => {
      const ref = { current: null as HTMLDivElement | null };
      render(
        <InputGroup ref={ref}>
          <input type="text" />
        </InputGroup>
      );
      expect(ref.current).toBeInstanceOf(HTMLDivElement);
    });
  });

  describe("HTML attribute forwarding", () => {
    it("forwards aria-label", () => {
      render(
        <InputGroup aria-label="URL entry">
          <input type="text" />
        </InputGroup>
      );
      expect(screen.getByRole("group")).toHaveAttribute("aria-label", "URL entry");
    });

    it("forwards data-testid", () => {
      render(
        <InputGroup data-testid="search-group">
          <input type="text" />
        </InputGroup>
      );
      expect(screen.getByTestId("search-group")).toBeInTheDocument();
    });

    it("renders as a div element", () => {
      const { container } = render(
        <InputGroup>
          <input type="text" />
        </InputGroup>
      );
      expect(container.firstElementChild?.tagName).toBe("DIV");
    });
  });

  describe("without className", () => {
    it("renders only the group CSS class when no className provided", () => {
      const { container } = render(
        <InputGroup>
          <input type="text" />
        </InputGroup>
      );
      // className should contain the module class but no extra tokens
      expect(container.firstElementChild?.className).not.toMatch(/undefined/);
    });
  });
});
