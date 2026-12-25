import { describe, expect, it } from "vitest";
import { RECOVERY_CASES_PREFIX, recoveryCaseEndpoints } from "./recovery-cases.js";
import {
  RECOVERY_CASE_RESOLUTION_NOTE_MAX,
  RECOVERY_CASE_SUMMARY_MAX,
} from "../schemas/recovery-case.js";

describe("recoveryCaseEndpoints", () => {
  it("mounts list/create/get/update under /api/v1/recovery-cases", () => {
    expect(RECOVERY_CASES_PREFIX).toBe("/api/v1/recovery-cases");
    expect(recoveryCaseEndpoints.list.method).toBe("GET");
    expect(recoveryCaseEndpoints.list.path).toBe(RECOVERY_CASES_PREFIX);
    expect(recoveryCaseEndpoints.create.method).toBe("POST");
    expect(recoveryCaseEndpoints.create.path).toBe(RECOVERY_CASES_PREFIX);
    expect(recoveryCaseEndpoints.get.method).toBe("GET");
    expect(recoveryCaseEndpoints.get.path).toBe(`${RECOVERY_CASES_PREFIX}/:id`);
    expect(recoveryCaseEndpoints.update.method).toBe("PATCH");
    expect(recoveryCaseEndpoints.update.path).toBe(`${RECOVERY_CASES_PREFIX}/:id`);
  });

  it("validates create body bounds", () => {
    const body = recoveryCaseEndpoints.create.body;
    expect(body.safeParse({ summary: "Cold main course" }).success).toBe(true);
    expect(body.safeParse({ summary: "Late seating", reservationId: "res_1" }).success).toBe(true);
    expect(body.safeParse({ summary: "   " }).success).toBe(false);
    expect(body.safeParse({ summary: "x".repeat(RECOVERY_CASE_SUMMARY_MAX + 1) }).success).toBe(
      false
    );
  });

  it("validates update body status and resolutionNote bounds", () => {
    const body = recoveryCaseEndpoints.update.body;
    expect(body.safeParse({ status: "RESOLVED", resolutionNote: "Comp dessert" }).success).toBe(
      true
    );
    expect(body.safeParse({ status: "INVALID" }).success).toBe(false);
    expect(
      body.safeParse({ resolutionNote: "x".repeat(RECOVERY_CASE_RESOLUTION_NOTE_MAX + 1) }).success
    ).toBe(false);
  });
});
