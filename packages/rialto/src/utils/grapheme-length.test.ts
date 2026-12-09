import { afterEach, describe, expect, it } from "vitest";
import { countGraphemes } from "./grapheme-length";

const originalSegmenter = Intl.Segmenter;

afterEach(() => {
  Object.defineProperty(Intl, "Segmenter", {
    configurable: true,
    writable: true,
    value: originalSegmenter,
  });
});

describe("countGraphemes", () => {
  it("counts plain ASCII as one character per code unit", () => {
    expect(countGraphemes("")).toBe(0);
    expect(countGraphemes("hello")).toBe(5);
    expect(countGraphemes("hello".repeat(20))).toBe(100);
  });

  it("counts an emoji as one character, not two UTF-16 code units", () => {
    expect("😀".length).toBe(2);
    expect(countGraphemes("😀")).toBe(1);
    expect(countGraphemes("😀".repeat(100))).toBe(100);
  });

  it("counts a combined family emoji as one character", () => {
    // 👨 + ZWJ + 👩 + ZWJ + 👧 is one grapheme and eight UTF-16 code units.
    expect("👨‍👩‍👧".length).toBe(8);
    expect(countGraphemes("👨‍👩‍👧")).toBe(1);
    expect(countGraphemes("hi 👨‍👩‍👧")).toBe(4);
  });

  it("counts a base letter plus a combining mark as one character", () => {
    expect(countGraphemes("e\u0301")).toBe(1);
  });

  it("falls back to Unicode code points when Intl.Segmenter is missing", () => {
    Object.defineProperty(Intl, "Segmenter", {
      configurable: true,
      writable: true,
      value: undefined,
    });

    expect(countGraphemes("hello")).toBe(5);
    expect(countGraphemes("😀")).toBe(1);
    // Without the segmenter a ZWJ sequence stays several code points.
    expect(countGraphemes("👨‍👩‍👧")).toBe(5);
  });
});
