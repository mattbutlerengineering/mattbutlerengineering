import { render, screen } from "@testing-library/react";
import { axe } from "vitest-axe";
import { describe, it, expect, vi } from "vitest";
import { FieldWidget } from "./FieldWidget.js";
import type { FieldDescriptor } from "./useChatStream.js";
import { RialtoLocaleProvider } from "../../i18n/RialtoLocaleProvider";
import { esMX } from "../../i18n/locales/es-MX";

type FieldKind = FieldDescriptor["kind"];

const ERROR = "Please check this field";

const CASES: [FieldKind, string, unknown][] = [
  ["text", "textbox", "Hello"],
  ["longText", "textbox", "Notes"],
  ["number", "spinbutton", 4],
  ["money", "textbox", 1250],
  ["boolean", "switch", true],
  ["date", "combobox", "2026-12-05"],
  ["time", "combobox", "19:30"],
  ["partySize", "spinbutton", 2],
  ["table", "combobox", "a"],
  ["days", "checkbox", ["a"]],
  ["tags", "textbox", ["vegan"]],
  ["select", "combobox", "a"],
];

function descriptor(kind: FieldKind, value: unknown, error?: string): FieldDescriptor {
  return {
    field: `f_${kind}`,
    kind,
    label: `Label ${kind}`,
    value,
    error,
    options: [
      { value: "a", label: "Alpha" },
      { value: "b", label: "Beta" },
    ],
  };
}

function edit(d: FieldDescriptor) {
  return <FieldWidget mode="edit" descriptor={d} onChange={vi.fn()} />;
}

describe("FieldWidget errors", () => {
  it.each(CASES)("describes the %s control with its error", (kind, role, value) => {
    render(edit(descriptor(kind, value, ERROR)));
    for (const control of screen.getAllByRole(role)) {
      expect(control).toHaveAccessibleDescription(ERROR);
      expect(control).toHaveAttribute("aria-invalid", "true");
    }
  });

  it.each(CASES)("announces a new %s error", (kind, _role, value) => {
    const { rerender } = render(edit(descriptor(kind, value)));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    rerender(edit(descriptor(kind, value, ERROR)));
    expect(screen.getByRole("alert")).toHaveTextContent(ERROR);
  });

  it.each(CASES)("has no axe violations for %s with an error", async (kind, _role, value) => {
    const { container } = render(edit(descriptor(kind, value, ERROR)));
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();
  });
});

describe("FieldWidget locale", () => {
  function read(d: FieldDescriptor) {
    return render(
      <RialtoLocaleProvider locale="es-MX" messages={esMX}>
        <dl>
          <FieldWidget mode="read" descriptor={d} />
        </dl>
      </RialtoLocaleProvider>
    );
  }

  it.each([
    [null, "Sin definir"],
    [true, "Sí"],
    [false, "No"],
  ])("reads boolean %s from the locale", (value, text) => {
    read(descriptor("boolean", value));
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("formats a date in the provider locale", () => {
    read(descriptor("date", "2026-12-05"));
    expect(screen.getByText("5 de diciembre de 2026")).toBeInTheDocument();
  });
});
