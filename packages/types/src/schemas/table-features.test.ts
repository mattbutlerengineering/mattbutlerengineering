import { describe, expect, it } from "vitest";
import { CreateTableBodySchema, UpdateTableBodySchema } from "./reservation-requests.js";
import { TABLE_FEATURES } from "../table.js";

// #12501: owners tag tables (window, booth, ...) so the booking widget can
// show guests the seat they want.
describe("table features (#12501)", () => {
  it("lists the six owner-taggable features", () => {
    expect([...TABLE_FEATURES]).toEqual(["window", "booth", "patio", "bar", "quiet", "view"]);
  });

  it("accepts known features on update and create", () => {
    expect(UpdateTableBodySchema.parse({ features: ["window", "quiet"] }).features).toEqual([
      "window",
      "quiet",
    ]);
    expect(
      CreateTableBodySchema.parse({ name: "T1", capacity: 2, features: ["bar"] }).features
    ).toEqual(["bar"]);
  });

  it("rejects an unknown feature", () => {
    expect(UpdateTableBodySchema.safeParse({ features: ["jacuzzi"] }).success).toBe(false);
  });
});
