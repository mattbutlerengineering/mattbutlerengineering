import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChoiceCard } from "./ChoiceCard";
import { RialtoLocaleProvider } from "../../i18n/RialtoLocaleProvider";
import { esMX } from "../../i18n/locales/es-MX";

const OPTIONS = [
  { value: "lunch", label: "Lunch" },
  { value: "dinner", label: "Dinner" },
];

function setup(props: Partial<React.ComponentProps<typeof ChoiceCard>> = {}) {
  const onAnswer = vi.fn();
  const onSkip = vi.fn();
  render(
    <ChoiceCard
      prompt="Which service?"
      options={OPTIONS}
      onAnswer={onAnswer}
      onSkip={onSkip}
      {...props}
    />
  );
  return { onAnswer, onSkip };
}

describe("ChoiceCard", () => {
  it("lists the recommended option first with a tag and its reason (#12617)", () => {
    setup({ recommended: "dinner", recommendedReason: "Most guests book dinner" });
    const radios = screen.getAllByRole("radio");
    expect(radios[0]).toHaveAccessibleName(/Dinner/);
    expect(screen.getByText("Recommended")).toBeInTheDocument();
    expect(screen.getByText("Most guests book dinner")).toBeInTheDocument();
    expect(radios[1]).toHaveAccessibleName(/Lunch/);
  });

  it("names the group by the question and lists radios for a single choice", () => {
    setup();
    expect(screen.getByRole("group", { name: "Which service?" })).toBeInTheDocument();
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  });

  it("keeps Send disabled until something is chosen", async () => {
    setup();
    const send = screen.getByRole("button", { name: "Send answer" });
    expect(send).toBeDisabled();
    await userEvent.click(screen.getByRole("radio", { name: "Dinner" }));
    expect(send).toBeEnabled();
  });

  it("answers with the chosen label", async () => {
    const { onAnswer } = setup();
    await userEvent.click(screen.getByRole("radio", { name: "Dinner" }));
    await userEvent.click(screen.getByRole("button", { name: "Send answer" }));
    expect(onAnswer).toHaveBeenCalledWith({ values: ["dinner"], text: "Dinner" });
  });

  it("uses checkboxes and a hint when several answers are allowed, joining labels", async () => {
    const { onAnswer } = setup({ multi: true });
    expect(screen.getByText("Choose all that apply")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: "Lunch" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Dinner" }));
    await userEvent.click(screen.getByRole("button", { name: "Send answer" }));
    expect(onAnswer).toHaveBeenCalledWith({ values: ["lunch", "dinner"], text: "Lunch, Dinner" });
  });

  it("offers no Other field unless allowOther", () => {
    setup();
    expect(screen.queryByRole("radio", { name: "Other" })).not.toBeInTheDocument();
  });

  it("reveals a text field for Other and answers with its text", async () => {
    const { onAnswer } = setup({ allowOther: true });
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Other" }));
    const send = screen.getByRole("button", { name: "Send answer" });
    expect(send).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox", { name: "Your answer" }), "Brunch");
    expect(send).toBeEnabled();
    await userEvent.click(send);
    expect(onAnswer).toHaveBeenCalledWith({ values: [], other: "Brunch", text: "Brunch" });
  });

  it("combines choices and Other text when multi", async () => {
    const { onAnswer } = setup({ multi: true, allowOther: true });
    await userEvent.click(screen.getByRole("checkbox", { name: "Lunch" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Other" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Your answer" }), "Brunch");
    await userEvent.click(screen.getByRole("button", { name: "Send answer" }));
    expect(onAnswer).toHaveBeenCalledWith({
      values: ["lunch"],
      other: "Brunch",
      text: "Lunch, Brunch",
    });
  });

  it("choosing a listed option clears Other when single", async () => {
    setup({ allowOther: true });
    await userEvent.click(screen.getByRole("radio", { name: "Other" }));
    await userEvent.click(screen.getByRole("radio", { name: "Lunch" }));
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("Skip calls onSkip and never onAnswer", async () => {
    const { onAnswer, onSkip } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("takes its words from the locale", () => {
    render(
      <RialtoLocaleProvider locale="es-MX" messages={esMX}>
        <ChoiceCard prompt="P" options={OPTIONS} onAnswer={() => {}} onSkip={() => {}} />
      </RialtoLocaleProvider>
    );
    expect(screen.getByRole("button", { name: esMX.choiceSkip })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: esMX.choiceSend })).toBeInTheDocument();
  });

  it("forwards ref, className and extra props", () => {
    const ref = createRef<HTMLFieldSetElement>();
    render(
      <ChoiceCard
        ref={ref}
        className="mine"
        data-testid="cc"
        prompt="P"
        options={OPTIONS}
        onAnswer={() => {}}
        onSkip={() => {}}
      />
    );
    expect(ref.current).toBe(screen.getByTestId("cc"));
    expect(ref.current?.className).toMatch(/mine/);
  });
});
