import { describe, expect, it } from "vitest";
import {
  PUBLIC_DEMO_EVENTS_PATH,
  PUBLIC_DEMO_RESET_PATH,
  PUBLIC_DEMO_SESSIONS_PATH,
  publicDemoEndpoints,
} from "./public-demo.js";

describe("publicDemoEndpoints", () => {
  it("declares the three public demo POSTs", () => {
    expect(publicDemoEndpoints.start.method).toBe("POST");
    expect(publicDemoEndpoints.reset.method).toBe("POST");
    expect(publicDemoEndpoints.event.method).toBe("POST");
    expect(publicDemoEndpoints.start.path).toBe(PUBLIC_DEMO_SESSIONS_PATH);
    expect(publicDemoEndpoints.reset.path).toBe(PUBLIC_DEMO_RESET_PATH);
    expect(publicDemoEndpoints.event.path).toBe(PUBLIC_DEMO_EVENTS_PATH);
  });
});
