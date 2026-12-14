import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PromptStarters } from "./PromptStarters";
import { RialtoLocaleProvider } from "../../i18n/RialtoLocaleProvider";
import { esMX } from "../../i18n/locales/es-MX";

const STARTERS = [
  { label: "Tonight's covers", description: "See who is booked tonight", prompt: "Who is booked?" },
  { label: "Open tables" },
];

describe("PromptStarters", () => {
  it("renders one button per starter inside a named group", () => {
    render(<PromptStarters starters={STARTERS} onSelect={() => {}} />);
    expect(screen.getByRole("group", { name: "Ways to start" })).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });

  it("shows the label and the optional description", () => {
    render(<PromptStarters starters={STARTERS} onSelect={() => {}} />);
    expect(screen.getByText("Tonight's covers")).toBeInTheDocument();
    expect(screen.getByText("See who is booked tonight")).toBeInTheDocument();
  });

  it("sends the prompt when one is given, else the label", async () => {
    const onSelect = vi.fn();
    render(<PromptStarters starters={STARTERS} onSelect={onSelect} />);
    await userEvent.click(screen.getByRole("button", { name: /Tonight's covers/ }));
    await userEvent.click(screen.getByRole("button", { name: /Open tables/ }));
    expect(onSelect).toHaveBeenNthCalledWith(1, "Who is booked?");
    expect(onSelect).toHaveBeenNthCalledWith(2, "Open tables");
  });

  it("accepts bare strings as label-only starters", async () => {
    const onSelect = vi.fn();
    render(<PromptStarters starters={["Any no-shows?"]} onSelect={onSelect} />);
    await userEvent.click(screen.getByRole("button", { name: "Any no-shows?" }));
    expect(onSelect).toHaveBeenCalledWith("Any no-shows?");
  });

  it("renders the icon decoratively", () => {
    render(
      <PromptStarters
        starters={[{ label: "Covers", icon: <svg data-testid="ico" /> }]}
        onSelect={() => {}}
      />
    );
    expect(screen.getByTestId("ico").closest("[aria-hidden='true']")).not.toBeNull();
  });

  it("renders nothing for an empty list", () => {
    const { container } = render(<PromptStarters starters={[]} onSelect={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("takes its group name from the locale", () => {
    render(
      <RialtoLocaleProvider locale="es-MX" messages={esMX}>
        <PromptStarters starters={STARTERS} onSelect={() => {}} />
      </RialtoLocaleProvider>
    );
    expect(screen.getByRole("group", { name: esMX.promptStarters })).toBeInTheDocument();
  });

  it("forwards ref, className and extra props", () => {
    const ref = createRef<HTMLDivElement>();
    render(
      <PromptStarters
        ref={ref}
        className="mine"
        data-testid="ps"
        starters={STARTERS}
        onSelect={() => {}}
      />
    );
    expect(ref.current).toBe(screen.getByTestId("ps"));
    expect(ref.current?.className).toMatch(/mine/);
  });
});

describe("PromptStarters duplicate labels", () => {
  it("renders two starters with the same label without a React key warning", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <PromptStarters
        starters={["Book a table", { label: "Book a table", prompt: "Book for 4" }]}
        onSelect={() => {}}
      />
    );
    expect(screen.getAllByRole("button", { name: /Book a table/ })).toHaveLength(2);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});
