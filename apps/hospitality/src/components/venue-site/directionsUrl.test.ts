import { describe, it, expect } from "vitest";
import { directionsUrl } from "./directionsUrl.js";

const address = {
  line1: "12 Rue Saint-Denis & Co",
  line2: "Suite #4",
  city: "Montréal",
  region: "QC",
  postalCode: "H2X 1K2",
  country: "CA",
};

describe("directionsUrl", () => {
  it("builds a Google Maps search URL from the address", () => {
    const url = new URL(directionsUrl(address));
    expect(url.origin).toBe("https://www.google.com");
    expect(url.pathname).toBe("/maps/search/");
    expect(url.searchParams.get("api")).toBe("1");
    expect(url.searchParams.get("query")).toBe(
      "12 Rue Saint-Denis & Co, Suite #4, Montréal, QC, H2X 1K2, CA"
    );
  });

  it("URL-encodes ampersands, hashes and accents", () => {
    const raw = directionsUrl(address);
    expect(raw).not.toContain("& Co");
    expect(raw).not.toContain("#4");
    expect(raw).toContain("%26");
    expect(raw).toContain("%23");
    expect(raw).toContain("Montr%C3%A9al");
  });

  it("omits line2 when absent", () => {
    const url = new URL(directionsUrl({ ...address, line2: undefined }));
    expect(url.searchParams.get("query")).toBe(
      "12 Rue Saint-Denis & Co, Montréal, QC, H2X 1K2, CA"
    );
  });
});
