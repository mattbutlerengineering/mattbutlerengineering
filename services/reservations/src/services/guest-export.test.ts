import { describe, it, expect } from "vitest";
import {
  CSV_HEADER,
  csvCell,
  guestToCsvRow,
  neutralizeFormula,
  streamGuestCsv,
  type GuestExportRecord,
} from "./guest-export.js";

function record(overrides: Partial<GuestExportRecord> = {}): GuestExportRecord {
  return {
    name: "Ada Lovelace",
    email: "ada@example.com",
    phone: "+1-555-0100",
    visitCount: 3,
    noShowCount: 0,
    lastVisit: new Date("2026-11-01T19:00:00.000Z"),
    lifetimeSpend: "120.50",
    tags: ["regular"],
    dietaryRestrictions: ["vegan"],
    communicationPreference: "both",
    unsubscribed: false,
    ...overrides,
  };
}

async function collect(
  batches: GuestExportRecord[][],
  options: { segment?: "all" | "vip" | "repeat" | "new"; marketingOnly?: boolean } = {}
): Promise<{ text: string; rows: number; chunks: string[] }> {
  const chunks: string[] = [];
  const result = await streamGuestCsv({
    batches: (async function* () {
      for (const batch of batches) yield batch;
    })(),
    write: async (chunk) => {
      chunks.push(chunk);
    },
    segment: options.segment ?? "all",
    marketingOnly: options.marketingOnly ?? false,
  });
  return { text: chunks.join(""), rows: result.rowCount, chunks };
}

describe("neutralizeFormula", () => {
  it.each(["+1234567", "+15550100123", "+123456789012345"])(
    "leaves the international phone number %j unchanged (#14379)",
    (value) => {
      expect(neutralizeFormula(value)).toBe(value);
    }
  );

  it.each([
    "+123456",
    "+1234567890123456",
    "+1+1",
    "+1-555-0100",
    "+1 555 010 0123",
    "+15550100123\n=1",
    "+15550100123\n",
    "-15550100123",
    "=15550100123",
  ])("still neutralizes %j", (value) => {
    expect(neutralizeFormula(value)).toBe(`'${value}`);
  });

  it.each(["=CMD|' /C calc'!A0", "+1+1", "-2+3", "@SUM(A1)", "\tcmd", "\rcmd"])(
    "prefixes %j with a single quote",
    (value) => {
      expect(neutralizeFormula(value)).toBe(`'${value}`);
    }
  );

  it("leaves ordinary text alone", () => {
    expect(neutralizeFormula("Ada Lovelace")).toBe("Ada Lovelace");
  });
});

describe("csvCell", () => {
  it("quotes cells with commas, quotes and newlines, doubling quotes (RFC 4180)", () => {
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("line1\nline2")).toBe('"line1\nline2"');
  });

  it("neutralizes then quotes a formula cell containing a comma", () => {
    expect(csvCell("=A1,B1")).toBe('"\'=A1,B1"');
  });

  it("renders null as an empty cell", () => {
    expect(csvCell(null)).toBe("");
  });
});

describe("guestToCsvRow", () => {
  it("never carries internal ids, notes or tokens", () => {
    expect(CSV_HEADER).not.toMatch(/\bid\b|token|stripe|notes/i);
  });

  it("derives marketingOptIn from the contact policy", () => {
    expect(guestToCsvRow(record()).split(",").at(-1)).toBe("true\r\n");
    expect(
      guestToCsvRow(record({ unsubscribed: true }))
        .split(",")
        .at(-1)
    ).toBe("false\r\n");
    expect(
      guestToCsvRow(record({ communicationPreference: "transactional_only" }))
        .split(",")
        .at(-1)
    ).toBe("false\r\n");
  });
});

describe("streamGuestCsv", () => {
  it("writes a header-only CSV for an empty guest list", async () => {
    const { text, rows } = await collect([]);

    expect(text).toBe(CSV_HEADER);
    expect(rows).toBe(0);
  });

  it("neutralizes formula-injection in names", async () => {
    const { text } = await collect([[record({ name: "=CMD|' /C calc'!A0" })]]);

    expect(text).toContain("'=CMD|' /C calc'!A0");
    expect(text).not.toMatch(/\r\n=CMD/);
  });

  it("marks unsubscribed guests marketingOptIn=false by default", async () => {
    const { text, rows } = await collect([[record({ unsubscribed: true })]]);

    expect(rows).toBe(1);
    expect(text.trimEnd().endsWith(",false")).toBe(true);
  });

  it("omits unsubscribed guests entirely when marketingOnly", async () => {
    const { text, rows } = await collect(
      [[record({ name: "Keep" }), record({ name: "Drop", unsubscribed: true })]],
      { marketingOnly: true }
    );

    expect(rows).toBe(1);
    expect(text).toContain("Keep");
    expect(text).not.toContain("Drop");
  });

  it("filters by segment", async () => {
    const { text, rows } = await collect(
      [[record({ name: "Fresh", visitCount: 0 }), record({ name: "Vip", tags: ["VIP"] })]],
      { segment: "vip" }
    );

    expect(rows).toBe(1);
    expect(text).toContain("Vip");
    expect(text).not.toContain("Fresh");
  });

  it("streams batch by batch without holding the whole list", async () => {
    const pulled: number[] = [];
    const written: number[] = [];
    const result = await streamGuestCsv({
      batches: (async function* () {
        for (let i = 0; i < 3; i++) {
          pulled.push(i);
          yield [record({ name: `Guest ${i}` })];
        }
      })(),
      write: async () => {
        written.push(pulled.length);
      },
      segment: "all",
      marketingOnly: false,
    });

    expect(result.rowCount).toBe(3);
    // header (0 batches pulled) then one write per batch as it arrives.
    expect(written).toEqual([0, 1, 2, 3]);
  });
});
