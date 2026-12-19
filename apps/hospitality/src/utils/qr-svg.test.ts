// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { downloadQrSvg, generateQrSvg, qrSvgToDataUrl } from "./qr-svg.js";

describe("qr-svg", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("generates a valid SVG QR code for a public booking URL", async () => {
    const svg = await generateQrSvg("https://eat-sheet.com/v/the-grand-table");
    expect(svg.trim().startsWith("<svg")).toBe(true);
    expect(svg).toContain("</svg>");
    expect(svg).toContain("viewBox");
    expect(svg).toContain("<path");
  });

  it("rejects empty or whitespace-only URLs", async () => {
    await expect(generateQrSvg("   ")).rejects.toThrow(/non-empty/i);
  });

  it.each([
    ["javascript:alert(1)", /http or https/i],
    ["data:text/html,<script>alert(1)</script>", /http or https/i],
    ["not a valid url", /valid http or https/i],
  ])("rejects unsafe or malformed URL %s", async (input, expectedError) => {
    await expect(generateQrSvg(input)).rejects.toThrow(expectedError);
  });

  it("encodes an SVG string as a safe image data URL", () => {
    const dataUrl = qrSvgToDataUrl('<svg viewBox="0 0 10 10"></svg>');
    expect(dataUrl.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    expect(decodeURIComponent(dataUrl.split(",")[1] ?? "")).toBe('<svg viewBox="0 0 10 10"></svg>');
  });

  it("downloads an SVG file and revokes the object URL asynchronously", () => {
    const createObjectURL = vi.fn(() => "blob:qr-svg-1");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL,
      revokeObjectURL,
    });

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const appendSpy = vi.spyOn(document.body, "appendChild");

    downloadQrSvg("<svg></svg>", "grand-table-booking-qr.svg");

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const createdAnchor = appendSpy.mock.calls.find(
      ([node]) => node instanceof HTMLAnchorElement
    )?.[0] as HTMLAnchorElement | undefined;
    expect(createdAnchor?.download).toBe("grand-table-booking-qr.svg");
    expect(createdAnchor?.href).toBe("blob:qr-svg-1");
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).not.toHaveBeenCalled();

    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:qr-svg-1");
  });

  it("cleans up the anchor and revokes the Blob URL even if click() throws", () => {
    const createObjectURL = vi.fn(() => "blob:qr-svg-err");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL,
      revokeObjectURL,
    });

    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {
      throw new Error("blocked");
    });

    expect(() => downloadQrSvg("<svg></svg>", "err.svg")).toThrow("blocked");
    expect(document.querySelectorAll("a[download='err.svg']")).toHaveLength(0);

    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:qr-svg-err");
  });
});
