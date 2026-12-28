import type { ReactElement } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Autocomplete } from "../components/Autocomplete";
import { Checkbox, RadioGroup } from "../components/Checkbox";
import { Combobox } from "../components/Combobox";
import { DatePicker } from "../components/DatePicker";
import { FileUpload } from "../components/FileUpload";
import { ImageUpload } from "../components/ImageUpload";
import { Input } from "../components/Input";
import { NumberInput } from "../components/NumberInput";
import { PinInput } from "../components/PinInput";
import { Select } from "../components/Select";
import { Slider } from "../components/Slider";
import { TagsInput } from "../components/TagsInput";
import { TextArea } from "../components/TextArea";
import { Toggle } from "../components/Toggle";

/**
 * A `required` field that holds a value must not block native form submission (#14517, #14565).
 * The trap is an input the component clears after each entry: its own value stays empty, so a
 * bare native `required` is invalid for good. Add every new field with a `required` prop here.
 */
const options = [
  { value: "a", label: "Alpha" },
  { value: "b", label: "Beta" },
];
const noop = vi.fn();

const FILLED: Record<string, ReactElement> = {
  Autocomplete: <Autocomplete label="Field" options={options} value="Alpha" required />,
  Checkbox: <Checkbox label="Field" checked onCheckedChange={noop} required />,
  Combobox: <Combobox label="Field" options={options} value="a" onChange={noop} required />,
  "Combobox (multiple)": (
    <Combobox label="Field" options={options} multiple values={["a"]} required />
  ),
  DatePicker: <DatePicker label="Field" value="2026-12-28" onChange={noop} required />,
  "DatePicker (editable)": (
    <DatePicker label="Field" value="2026-12-28" onChange={noop} editable required />
  ),
  ImageUpload: <ImageUpload label="Field" value="https://example.test/logo.png" required />,
  Input: <Input label="Field" defaultValue="text" required />,
  NumberInput: <NumberInput label="Field" value={2} onChange={noop} required />,
  PinInput: <PinInput label="Field" value="1234" required />,
  RadioGroup: (
    <RadioGroup name="field" label="Field" options={options} value="a" onChange={noop} required />
  ),
  Select: <Select label="Field" options={options} value="a" required />,
  Slider: <Slider label="Field" value={5} onChange={noop} required />,
  TagsInput: <TagsInput label="Field" defaultValue={["vegan"]} required />,
  TextArea: <TextArea label="Field" defaultValue="text" required />,
  Toggle: <Toggle label="Field" checked onCheckedChange={noop} required />,
};

const formOf = (container: HTMLElement) => container.querySelector("form") as HTMLFormElement;

describe("a required field that holds a value lets its form submit", () => {
  it.each(Object.entries(FILLED))("%s", (_name, field) => {
    const { container } = render(<form>{field}</form>);
    expect(formOf(container).checkValidity()).toBe(true);
  });

  it("FileUpload", () => {
    const { container } = render(
      <form>
        <FileUpload label="Field" required />
      </form>
    );
    const zone = screen.getByRole("button", { name: "Choose files" }).parentElement as HTMLElement;
    fireEvent.drop(zone, { dataTransfer: { files: [new File(["x"], "a.pdf")] } });
    expect(formOf(container).checkValidity()).toBe(true);
  });
});
