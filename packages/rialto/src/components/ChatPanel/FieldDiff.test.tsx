import { useState } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { describe, it, expect, vi } from "vitest";
import { FieldDiff, hasDiff } from "./FieldDiff.js";
import { ProposalCard } from "./ProposalCard.js";
import { isFieldDescriptor } from "./chatStreamWire.js";
import { RialtoLocaleProvider } from "../../i18n/RialtoLocaleProvider";
import { esMX } from "../../i18n/locales/es-MX";
import type { FieldDescriptor } from "./useChatStream.js";

const MONEY: FieldDescriptor = {
  field: "deposit",
  kind: "money",
  label: "Deposit",
  value: 5000,
  previous: 2500,
};

function renderDiff(descriptor: FieldDescriptor = MONEY, current: unknown = descriptor.value) {
  const onRevert = vi.fn();
  const view = render(
    <div>
      <FieldDiff descriptor={descriptor} current={current} onRevert={onRevert} />
    </div>
  );
  return { ...view, onRevert };
}

describe("hasDiff", () => {
  it("is true only when previous is present and differs", () => {
    expect(hasDiff(MONEY)).toBe(true);
    expect(hasDiff({ ...MONEY, previous: 5000 })).toBe(false);
    expect(hasDiff({ ...MONEY, previous: undefined })).toBe(false);
    expect(
      hasDiff({ field: "tags", kind: "tags", label: "T", value: ["a"], previous: ["b"] })
    ).toBe(true);
    expect(
      hasDiff({ field: "tags", kind: "tags", label: "T", value: ["a"], previous: ["a"] })
    ).toBe(false);
  });
});

describe("wire", () => {
  it("isFieldDescriptor accepts a descriptor with and without previous", () => {
    expect(isFieldDescriptor({ field: "a", kind: "text", label: "A", previous: "x" })).toBe(true);
    expect(isFieldDescriptor({ field: "a", kind: "text", label: "A" })).toBe(true);
  });
});

describe("FieldDiff", () => {
  it("shows the old then the new value in text, formatted by kind", () => {
    renderDiff();
    expect(screen.getByText("$25.00")).toBeInTheDocument();
    expect(screen.getByText("$50.00")).toBeInTheDocument();
    expect(screen.getByText("was")).toBeInTheDocument();
    expect(screen.getByText("now")).toBeInTheDocument();
    const text = document.body.textContent ?? "";
    expect(text.indexOf("$25.00")).toBeLessThan(text.indexOf("$50.00"));
  });

  it("formats dates and times through the read widgets", () => {
    renderDiff({
      field: "date",
      kind: "date",
      label: "Date",
      value: "2026-12-25",
      previous: "2026-12-24",
    });
    expect(screen.getByText("December 24, 2026")).toBeInTheDocument();
    expect(screen.getByText("December 25, 2026")).toBeInTheDocument();
  });

  it("shows the current edit, not the proposed value, as now", () => {
    renderDiff(MONEY, 7500);
    expect(screen.getByText("$75.00")).toBeInTheDocument();
  });

  it("reverts through a button named for the field", async () => {
    const { onRevert } = renderDiff();
    await userEvent.click(screen.getByRole("button", { name: "Revert Deposit" }));
    expect(onRevert).toHaveBeenCalledTimes(1);
  });

  it("marks Revert unavailable, without removing it from the tab order, once the value is the previous one", async () => {
    const { onRevert } = renderDiff(MONEY, 2500);
    const revert = screen.getByRole("button", { name: "Revert Deposit" });
    expect(revert).toHaveAttribute("aria-disabled", "true");
    expect(revert).not.toBeDisabled();
    await userEvent.click(revert);
    expect(onRevert).not.toHaveBeenCalled();
  });

  it("keeps keyboard focus on Revert after it is pressed", async () => {
    // A disabled button loses focus to <body>: pressing Revert must not strand the user.
    function Stateful() {
      const [current, setCurrent] = useState<unknown>(MONEY.value);
      return (
        <FieldDiff
          descriptor={MONEY}
          current={current}
          onRevert={() => setCurrent(MONEY.previous)}
        />
      );
    }
    render(<Stateful />);
    const revert = screen.getByRole("button", { name: "Revert Deposit" });
    revert.focus();
    await userEvent.keyboard("{Enter}");
    expect(revert).toHaveAttribute("aria-disabled", "true");
    expect(revert).toHaveFocus();
  });

  it("names the old value as not set when previous is empty", () => {
    renderDiff({ field: "notes", kind: "text", label: "Notes", value: "Hi", previous: "" });
    expect(screen.getByText("Not set")).toBeInTheDocument();
  });

  it("has no axe violations", async () => {
    const { container } = renderDiff();
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();
  });

  it("is localized", () => {
    render(
      <RialtoLocaleProvider locale="es-MX" messages={esMX}>
        <div>
          <FieldDiff descriptor={MONEY} current={5000} onRevert={() => {}} />
        </div>
      </RialtoLocaleProvider>
    );
    expect(screen.getByText("antes")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Revertir Deposit" })).toBeInTheDocument();
  });
});

describe("ProposalCard with previous", () => {
  const fields: FieldDescriptor[] = [
    { field: "partySize", kind: "partySize", label: "Party size", value: 4, previous: 2 },
    { field: "guestName", kind: "text", label: "Guest", value: "Ada" },
  ];

  it("shows a diff only for the field whose previous differs", () => {
    render(
      <ProposalCard title="Update" fields={fields} onConfirm={() => {}} onCancel={() => {}} />
    );
    expect(screen.getAllByRole("button", { name: /^Revert/ })).toHaveLength(1);
    expect(screen.getAllByText("was")).toHaveLength(1);
  });

  it("revert restores the previous value in the edit state and the confirmed values", async () => {
    const onConfirm = vi.fn();
    const onEditsChange = vi.fn();
    render(
      <ProposalCard
        title="Update"
        fields={fields}
        onConfirm={onConfirm}
        onCancel={() => {}}
        onEditsChange={onEditsChange}
      />
    );
    await userEvent.click(screen.getByRole("button", { name: "Revert Party size" }));
    expect(onEditsChange).toHaveBeenLastCalledWith(expect.objectContaining({ partySize: 2 }));
    expect(screen.getByRole("spinbutton", { name: /Party size/ })).toHaveValue("2");
    await userEvent.click(screen.getByRole("button", { name: "Confirm action" }));
    expect(onConfirm).toHaveBeenCalledWith({ partySize: 2, guestName: "Ada" });
  });

  it("shows the diff inside a labelled region the user can scan", () => {
    render(
      <ProposalCard title="Update" fields={fields} onConfirm={() => {}} onCancel={() => {}} />
    );
    const region = screen.getByRole("group", { name: "Party size" });
    expect(within(region).getByText("was")).toBeInTheDocument();
  });
});
