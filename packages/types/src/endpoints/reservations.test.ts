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

describe("reservationsEndpoints (mutating routes)", () => {
  it("declares every status the mutating routes answer today", () => {
    expect(statuses(reservationsEndpoints.walkIn)).toEqual([201, 400, 401, 403, 409, 422, 500]);
    expect(statuses(reservationsEndpoints.create)).toEqual([201, 400, 401, 403, 409, 422, 500]);
    expect(statuses(reservationsEndpoints.update)).toEqual([
      200, 400, 401, 403, 404, 409, 422, 500,
    ]);
    expect(statuses(reservationsEndpoints.cancel)).toEqual([200, 401, 403, 404, 409, 500]);
  });

  it("mounts the mutating routes under the reservations prefix", () => {
    expect(reservationsEndpoints.walkIn).toMatchObject({
      method: "POST",
      path: `${RESERVATIONS_PREFIX}/walk-in`,
    });
    expect(reservationsEndpoints.create).toMatchObject({
      method: "POST",
      path: RESERVATIONS_PREFIX,
    });
    expect(reservationsEndpoints.update).toMatchObject({
      method: "PATCH",
      path: `${RESERVATIONS_PREFIX}/:id`,
    });
    expect(reservationsEndpoints.cancel).toMatchObject({
      method: "DELETE",
      path: `${RESERVATIONS_PREFIX}/:id`,
    });
  });

  it("rejects a walk-in party size of zero or less", () => {
    const base = { tableId: "t1", venueId: "v1" };
    expect(reservationsEndpoints.walkIn.body.safeParse({ ...base, partySize: 0 }).success).toBe(
      false
    );
    expect(reservationsEndpoints.walkIn.body.safeParse({ ...base, partySize: -2 }).success).toBe(
      false
    );
    expect(reservationsEndpoints.walkIn.body.safeParse({ ...base, partySize: 2 }).success).toBe(
      true
    );
  });

  it("accepts an update body with no fields set", () => {
    expect(reservationsEndpoints.update.body.safeParse({}).success).toBe(true);
  });
});
