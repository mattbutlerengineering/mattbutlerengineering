import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentsDir = resolve(import.meta.dirname, "../../components");

function readCoarseBlock(relativePath: string): string {
  const css = readFileSync(resolve(componentsDir, relativePath), "utf8");
  const match = css.match(/@media\s*\(pointer:\s*coarse\)\s*\{([\s\S]*?\n\})/);
  return match?.[1] ?? "";
}

describe("ADR-054 coarse-pointer 44px touch-target floor", () => {
  it("enforces min-block-size: 44px on Slider .trackArea", () => {
    const block = readCoarseBlock("Slider/Slider.module.css");
    expect(block).toContain(".trackArea");
    expect(block).toMatch(/min-block-size:\s*44px/);
  });

  it("enforces 44px inline and block minimums on Toggle .wrapper", () => {
    const block = readCoarseBlock("Toggle/Toggle.module.css");
    expect(block).toContain(".wrapper");
    expect(block).toMatch(/min-inline-size:\s*44px/);
    expect(block).toMatch(/min-block-size:\s*44px/);
  });

  it("enforces min-block-size: 44px on Autocomplete .input and .option", () => {
    const block = readCoarseBlock("Autocomplete/Autocomplete.module.css");
    expect(block).toContain(".input");
    expect(block).toContain(".option");
    expect(block).toMatch(/min-block-size:\s*44px/);
  });

  it("enforces min-block-size: 44px on TagsInput .box", () => {
    const block = readCoarseBlock("TagsInput/TagsInput.module.css");
    expect(block).toContain(".box");
    expect(block).toMatch(/min-block-size:\s*44px/);
  });

  it("enforces 44px touch floors on FileUpload .browse and .remove", () => {
    const block = readCoarseBlock("FileUpload/FileUpload.module.css");
    expect(block).toContain(".browse");
    expect(block).toContain(".remove");
    expect(block).toMatch(/min-inline-size:\s*44px/);
    expect(block).toMatch(/min-block-size:\s*44px/);
  });

  it("keeps ImageUpload .replaceButton visible and at least 44px on coarse pointers", () => {
    const block = readCoarseBlock("ImageUpload/ImageUpload.module.css");
    expect(block).toContain(".replaceButton");
    expect(block).toMatch(/opacity:\s*1/);
    expect(block).toMatch(/min-inline-size:\s*44px/);
    expect(block).toMatch(/min-block-size:\s*44px/);
  });

  it("enforces 44px touch floors on Pagination .page and .arrow", () => {
    const block = readCoarseBlock("Pagination/Pagination.module.css");
    expect(block).toContain(".page");
    expect(block).toContain(".arrow");
    expect(block).toMatch(/min-inline-size:\s*44px/);
    expect(block).toMatch(/min-block-size:\s*44px/);
  });

  it("enforces 44px touch floors on NumberInput .control, .stepper, and .small .stepper", () => {
    const block = readCoarseBlock("NumberInput/NumberInput.module.css");
    expect(block).toContain(".control");
    expect(block).toContain(".stepper");
    expect(block).toContain(".small .stepper");
    expect(block).toMatch(/min-inline-size:\s*44px/);
    expect(block).toMatch(/min-block-size:\s*44px/);
  });

  it("enforces 44px block floor on PinInput .cell and 44px .sm .cell", () => {
    const block = readCoarseBlock("PinInput/PinInput.module.css");
    expect(block).toContain(".cell");
    expect(block).toContain(".sm .cell");
    expect(block).toMatch(/min-block-size:\s*44px/);
    expect(block).toMatch(/width:\s*44px/);
  });

  it("enforces min-block-size: 44px on Listbox .option", () => {
    const block = readCoarseBlock("Listbox/Listbox.module.css");
    expect(block).toContain(".option");
    expect(block).toMatch(/min-block-size:\s*44px/);
  });

  it("enforces 44px touch floors on Calendar .navButton and .day", () => {
    const block = readCoarseBlock("Calendar/Calendar.module.css");
    expect(block).toContain(".navButton");
    expect(block).toContain(".day");
    expect(block).toMatch(/min-inline-size:\s*44px/);
    expect(block).toMatch(/min-block-size:\s*44px/);
    expect(block).toMatch(/grid-template-columns:\s*repeat\(7,\s*minmax\(0,\s*44px\)\)/);
  });

  it("enforces 44px touch floors on DateRange .navButton, --date-range-cell, and .day", () => {
    const block = readCoarseBlock("DateRange/DateRange.module.css");
    expect(block).toContain(".navButton");
    expect(block).toContain(".day");
    expect(block).toMatch(/--date-range-cell:\s*44px/);
    expect(block).toMatch(/min-inline-size:\s*44px/);
    expect(block).toMatch(/min-block-size:\s*44px/);
  });

  it("enforces min-block-size: 44px on TimePicker .option", () => {
    const block = readCoarseBlock("TimePicker/TimePicker.module.css");
    expect(block).toContain(".option");
    expect(block).toMatch(/min-block-size:\s*44px/);
  });
});
