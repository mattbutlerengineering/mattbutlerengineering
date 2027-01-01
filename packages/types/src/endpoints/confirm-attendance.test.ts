import { describe, expect, it } from "vitest";
import { confirmAttendanceEndpoint, CONFIRM_ATTENDANCE_PATH } from "./confirm-attendance.js";

describe("confirmAttendanceEndpoint", () => {
  it("is the guest's PATCH to the public confirm path", () => {
    expect(CONFIRM_ATTENDANCE_PATH).toBe("/public/v1/reservations/confirm");
    expect(confirmAttendanceEndpoint.method).toBe("PATCH");
    expect(confirmAttendanceEndpoint.path).toBe(CONFIRM_ATTENDANCE_PATH);
  });

  it("declares every status the route answers today", () => {
    expect(Object.keys(confirmAttendanceEndpoint.responses).map(Number)).toEqual([
      200, 400, 401, 403, 409, 410,
    ]);
  });

  it("keeps the token optional so a missing one stays the scope's 400, not a schema 400", () => {
    expect(confirmAttendanceEndpoint.query.safeParse({}).success).toBe(true);
  });
});
