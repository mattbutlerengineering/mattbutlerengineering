import { describe, expect, it } from "vitest";
import { searchText } from "./search-text";

describe("searchText", () => {
  it("drops case and accents, composed or not", () => {
    expect(searchText("Événements")).toBe("evenements");
    expect(searchText("JOSE\u0301")).toBe("jose");
    expect(searchText("Table 12")).toBe("table 12");
  });
});
