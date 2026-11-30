import { describe, expect, it } from "vitest";
import { reservationsEndpoints, RESERVATIONS_PREFIX } from "./reservations.js";

const statuses = (def: { responses: object }) => Object.keys(def.responses).map(Number);

describe("reservationsEndpoints (read routes)", () => {
  it("declares every status the read routes answer today", () => {
    expect(statuses(reservationsEndpoints.list)).toEqual([200, 401, 403]);
    expect(statuses(reservationsEndpoints.getMine)).toEqual([200, 401]);
    expect(statuses(reservationsEndpoints.get)).toEqual([200, 401, 403, 404]);
  });

  it("registers /me before /:id under the reservations prefix", () => {
    expect(reservationsEndpoints.list.path).toBe(RESERVATIONS_PREFIX);
    expect(reservationsEndpoints.getMine.path).toBe(`${RESERVATIONS_PREFIX}/me`);
    expect(reservationsEndpoints.get.path).toBe(`${RESERVATIONS_PREFIX}/:id`);
  });

  it("defaults pagination when no query params are sent", () => {
    expect(reservationsEndpoints.list.query.parse({})).toMatchObject({ page: "1", limit: "10" });
    expect(reservationsEndpoints.getMine.query.parse({})).toEqual({ page: "1", limit: "10" });
  });
});
