import { describe, it, expect } from "vitest";
import { formatBytes, matchesAccept } from "./file-validation";

function fakeFile(name: string, type: string): File {
  return new File([], name, { type });
}

describe("formatBytes", () => {
  it("formats sub-1KB sizes in bytes", () => {
    expect(formatBytes(500)).toBe("500B");
  });

  it("formats KB sizes with one decimal", () => {
    expect(formatBytes(2048)).toBe("2.0KB");
  });

  it("formats MB sizes with one decimal", () => {
    expect(formatBytes(1_572_864)).toBe("1.5MB");
  });

  it("takes the KB branch at exactly 1024 bytes", () => {
    expect(formatBytes(1024)).toBe("1.0KB");
  });

  it("takes the MB branch at exactly 1024*1024 bytes", () => {
    expect(formatBytes(1024 * 1024)).toBe("1.0MB");
  });
});

describe("matchesAccept", () => {
  it("matches by file extension", () => {
    expect(matchesAccept(fakeFile("report.pdf", "application/pdf"), ".pdf")).toBe(true);
    expect(matchesAccept(fakeFile("report.csv", "text/csv"), ".pdf")).toBe(false);
  });

  it("matches by wildcard MIME type", () => {
    expect(matchesAccept(fakeFile("photo.png", "image/png"), "image/*")).toBe(true);
    expect(matchesAccept(fakeFile("doc.pdf", "application/pdf"), "image/*")).toBe(false);
  });

  it("matches by exact MIME type", () => {
    expect(matchesAccept(fakeFile("doc.pdf", "application/pdf"), "application/pdf")).toBe(true);
  });
});
