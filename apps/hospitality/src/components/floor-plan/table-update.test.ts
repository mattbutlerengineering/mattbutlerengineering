import { describe, it, expect } from "vitest";
import type { Table } from "@mbe/types";
import { buildTableUpdate, tableToFormValues } from "./table-update.js";

const TABLE: Table = {
  id: "table-a",
  name: "Table A",
  tableNumber: "A1",
  capacity: 4,
  minCovers: 1,
  maxCovers: 4,
  location: "Window",
  isActive: true,
  priority: 0,
  status: "AVAILABLE",
  venueId: "venue-1",
  floorPlanId: "fp-1",
  shapeMetadata: { x: 100, y: 200, width: 80, height: 60, shape: "rectangle" },
  createdAt: "2025-01-01T00:00:00Z",
  updatedAt: "2025-01-01T00:00:00Z",
};

describe("tableToFormValues", () => {
  it("seeds every editable field from the table", () => {
    expect(tableToFormValues(TABLE)).toEqual({
      name: "Table A",
      tableNumber: "A1",
      capacity: "4",
      minCovers: "1",
      maxCovers: "4",
      location: "Window",
      sectionId: "",
      isActive: true,
      features: [],
      upgradeFee: "",
      minimumSpend: "",
    });
  });

  it("seeds upgradeFee and minimumSpend from cents as currency amounts (#12876)", () => {
    const values = tableToFormValues({
      ...TABLE,
      upgradeFeeCents: 2500,
      minimumSpendCents: 15050,
    });
    expect(values.upgradeFee).toBe("25");
    expect(values.minimumSpend).toBe("150.50");
  });

  it("seeds the section id, with no section as an empty string", () => {
    expect(tableToFormValues({ ...TABLE, sectionId: "section-1" }).sectionId).toBe("section-1");
    expect(tableToFormValues({ ...TABLE, sectionId: null }).sectionId).toBe("");
  });

  it("renders absent optional fields as empty strings, never 'null' or 'undefined'", () => {
    const values = tableToFormValues({ ...TABLE, tableNumber: null, location: null });
    expect(values.tableNumber).toBe("");
    expect(values.location).toBe("");
  });

  // A table with no explicit maximum still needs a value in a numeric input.
  // Seeding it from capacity keeps the field meaningful, and because the delta
  // is computed against these seeded values rather than the table itself,
  // leaving it alone still writes nothing.
  it("seeds maxCovers from capacity when the table has no explicit maximum", () => {
    expect(tableToFormValues({ ...TABLE, maxCovers: null }).maxCovers).toBe("4");
  });
});

describe("buildTableUpdate", () => {
  it("returns no changes when nothing was touched", () => {
    const seeded = tableToFormValues(TABLE);
    expect(buildTableUpdate(seeded, seeded)).toEqual({});
  });

  it("returns no changes for a table whose optional fields are all absent", () => {
    const seeded = tableToFormValues({
      ...TABLE,
      tableNumber: null,
      location: null,
      maxCovers: null,
    });
    expect(buildTableUpdate(seeded, seeded)).toEqual({});
  });

  it("sends only the fields that changed", () => {
    const seeded = tableToFormValues(TABLE);
    expect(buildTableUpdate(seeded, { ...seeded, name: "Booth 1", location: "Patio" })).toEqual({
      name: "Booth 1",
      location: "Patio",
    });
  });

  it("parses numeric fields to numbers", () => {
    const seeded = tableToFormValues(TABLE);
    expect(
      buildTableUpdate(seeded, { ...seeded, capacity: "6", minCovers: "2", maxCovers: "8" })
    ).toEqual({ capacity: 6, minCovers: 2, maxCovers: 8 });
  });

  it("trims text fields and ignores whitespace-only edits", () => {
    const seeded = tableToFormValues(TABLE);
    expect(buildTableUpdate(seeded, { ...seeded, name: "  Table A  " })).toEqual({});
    expect(buildTableUpdate(seeded, { ...seeded, name: "  Booth 1  " })).toEqual({
      name: "Booth 1",
    });
  });

  it("clears an optional text field to an empty string", () => {
    const seeded = tableToFormValues(TABLE);
    expect(buildTableUpdate(seeded, { ...seeded, location: "" })).toEqual({ location: "" });
  });

  it("sends isActive when the table is deactivated", () => {
    const seeded = tableToFormValues(TABLE);
    expect(buildTableUpdate(seeded, { ...seeded, isActive: false })).toEqual({ isActive: false });
  });

  // The form validates before submitting, but the builder is a boundary of its
  // own: an unparseable number must never reach the API as NaN.
  it.each(["", "0", "-3", "abc", "2.5"])("omits a numeric field holding %o", (raw) => {
    const seeded = tableToFormValues(TABLE);
    expect(buildTableUpdate(seeded, { ...seeded, capacity: raw })).toEqual({});
  });
});

describe("buildTableUpdate — section", () => {
  const initial = tableToFormValues({ ...TABLE, sectionId: "section-1" });

  it("sends nothing when the section is unchanged", () => {
    expect(buildTableUpdate(initial, { ...initial })).toEqual({});
  });

  it("sends the new section id", () => {
    expect(buildTableUpdate(initial, { ...initial, sectionId: "section-2" })).toEqual({
      sectionId: "section-2",
    });
  });

  it("sends null when the section is cleared", () => {
    expect(buildTableUpdate(initial, { ...initial, sectionId: "" })).toEqual({ sectionId: null });
  });
});

describe("buildTableUpdate — features (#12501)", () => {
  const initial = tableToFormValues({ ...TABLE, features: ["window"] });

  it("sends nothing when the tags are unchanged", () => {
    expect(buildTableUpdate(initial, { ...initial })).toEqual({});
  });

  it("sends the full new set, canonical order", () => {
    expect(buildTableUpdate(initial, { ...initial, features: ["window", "booth"] })).toEqual({
      features: ["window", "booth"],
    });
  });

  it("sends an empty set when every tag is cleared", () => {
    expect(buildTableUpdate(initial, { ...initial, features: [] })).toEqual({ features: [] });
  });
});

describe("buildTableUpdate — upgrade pricing (#12876)", () => {
  const initial = tableToFormValues({
    ...TABLE,
    upgradeFeeCents: 2500,
    minimumSpendCents: 15000,
  });

  it("sends nothing when pricing is unchanged", () => {
    expect(buildTableUpdate(initial, { ...initial })).toEqual({});
  });

  it("converts major currency units to exact integer cents without float drift", () => {
    const blank = tableToFormValues(TABLE);
    expect(
      buildTableUpdate(blank, { ...blank, upgradeFee: "19.99", minimumSpend: "150.5" })
    ).toEqual({
      upgradeFeeCents: 1999,
      minimumSpendCents: 15050,
    });
  });

  it("clears pricing fields to null when emptied", () => {
    expect(buildTableUpdate(initial, { ...initial, upgradeFee: "", minimumSpend: "" })).toEqual({
      upgradeFeeCents: null,
      minimumSpendCents: null,
    });
  });

  it.each(["-5", "abc", "10.123", "21474836.48"])(
    "omits an invalid USD pricing value %o",
    (raw) => {
      const blank = tableToFormValues(TABLE, "USD");
      expect(
        buildTableUpdate(blank, { ...blank, upgradeFee: raw, minimumSpend: raw }, "USD")
      ).toEqual({});
    }
  );

  it("handles 0-decimal currencies (JPY) without scaling by 100 and rejects fractional inputs (#12876)", () => {
    const seeded = tableToFormValues(
      { ...TABLE, upgradeFeeCents: 1500, minimumSpendCents: 10000 },
      "JPY"
    );
    expect(seeded.upgradeFee).toBe("1500");
    expect(seeded.minimumSpend).toBe("10000");

    expect(
      buildTableUpdate(seeded, { ...seeded, upgradeFee: "2000", minimumSpend: "15000" }, "JPY")
    ).toEqual({
      upgradeFeeCents: 2000,
      minimumSpendCents: 15000,
    });

    // Fractional yen is rejected
    expect(buildTableUpdate(seeded, { ...seeded, upgradeFee: "1500.5" }, "JPY")).toEqual({});
    // Postgres INT4 upper bound enforced
    expect(buildTableUpdate(seeded, { ...seeded, upgradeFee: "2147483648" }, "JPY")).toEqual({});
  });

  it("handles 3-decimal currencies (KWD) with exact fils conversion (#12876)", () => {
    const seeded = tableToFormValues(
      { ...TABLE, upgradeFeeCents: 2500, minimumSpendCents: 12345 },
      "KWD"
    );
    expect(seeded.upgradeFee).toBe("2.500");
    expect(seeded.minimumSpend).toBe("12.345");

    expect(
      buildTableUpdate(seeded, { ...seeded, upgradeFee: "3.125", minimumSpend: "20" }, "KWD")
    ).toEqual({
      upgradeFeeCents: 3125,
      minimumSpendCents: 20000,
    });

    // 4 decimal places rejected for KWD
    expect(buildTableUpdate(seeded, { ...seeded, upgradeFee: "3.1255" }, "KWD")).toEqual({});
  });
});
