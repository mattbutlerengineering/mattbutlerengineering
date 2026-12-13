import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FollowUpChips } from "./FollowUpChips";
import { RialtoLocaleProvider } from "../../i18n/RialtoLocaleProvider";
import { frCA } from "../../i18n/locales/fr-CA";

describe("FollowUpChips", () => {
  it("renders a chip per suggestion in a named group", () => {
    render(
      <FollowUpChips suggestions={["Move them to 8pm", "Email the party"]} onSelect={() => {}} />
    );
    expect(screen.getByRole("group", { name: "Suggested next steps" })).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });

  it("sends the chip text as chosen", async () => {
    const onSelect = vi.fn();
    render(<FollowUpChips suggestions={["Move them to 8pm"]} onSelect={onSelect} />);
    await userEvent.click(screen.getByRole("button", { name: "Move them to 8pm" }));
    expect(onSelect).toHaveBeenCalledWith("Move them to 8pm");
  });

  it("shows at most three chips", () => {
    render(<FollowUpChips suggestions={["a1", "b2", "c3", "d4", "e5"]} onSelect={() => {}} />);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["a1", "b2", "c3"]);
  });

  it("renders nothing for no suggestions", () => {
    const { container } = render(<FollowUpChips suggestions={[]} onSelect={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("drops blank and duplicate suggestions", () => {
    render(<FollowUpChips suggestions={["Same", " ", "Same", "Other"]} onSelect={() => {}} />);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Same", "Other"]);
  });

  it("takes its group name from the locale", () => {
    render(
      <RialtoLocaleProvider locale="fr-CA" messages={frCA}>
        <FollowUpChips suggestions={["Oui"]} onSelect={() => {}} />
      </RialtoLocaleProvider>
    );
    expect(screen.getByRole("group", { name: frCA.followUpChips })).toBeInTheDocument();
  });

  it("forwards ref, className and extra props", () => {
    const ref = createRef<HTMLDivElement>();
    render(
      <FollowUpChips
        ref={ref}
        className="mine"
        data-testid="chips"
        suggestions={["Yes"]}
        onSelect={() => {}}
      />
    );
    expect(ref.current).toBe(screen.getByTestId("chips"));
    expect(ref.current?.className).toMatch(/mine/);
  });
});
