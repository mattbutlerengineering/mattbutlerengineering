/* global Response, DOMException */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEMO_VENUE_SLUG,
  pickOpenDate,
  runGuestBookingPath,
} from "../check-guest-booking-path.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const TODAY = new Date("2026-11-28T08:00:00Z");

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

/** A fetch that answers by URL path suffix; records every request URL. */
function fakeFetch(routes) {
  const seen = [];
  const impl = async (url) => {
    seen.push(String(url));
    const path = new URL(url).pathname;
    const handler = path.endsWith("/availability/dates") ? routes.dates : routes.slots;
    return handler(new URL(url));
  };
  return { impl, seen };
}

describe("pickOpenDate", () => {
  it("returns the first date in the window that is not closed", () => {
    const closed = [{ date: "2026-11-28" }, { date: "2026-11-29" }];
    expect(pickOpenDate("2026-11-28", 5, closed)).toBe("2026-11-30");
  });

  it("returns null when every date in the window is closed", () => {
    expect(pickOpenDate("2026-11-28", 2, [{ date: "2026-11-28" }, { date: "2026-11-29" }])).toBe(
      null
    );
  });
});

describe("runGuestBookingPath", () => {
  const base = "https://api.example.test";

  it("passes when dates then slots both answer 2xx with a data array", async () => {
    const { impl, seen } = fakeFetch({
      dates: () => json({ data: [{ date: "2026-11-28" }] }),
      slots: () => json({ data: [] }),
    });
    const result = await runGuestBookingPath({ base, fetchImpl: impl, now: TODAY });
    expect(result.ok).toBe(true);
    expect(seen).toHaveLength(2);
    expect(seen[0]).toContain(
      `/public/v1/venues/${DEMO_VENUE_SLUG}/availability/dates?from=2026-11-28`
    );
    // today is closed, so the slots request asks for the next open date
    expect(seen[1]).toContain("/availability?date=2026-11-29&partySize=2");
  });

  it.each([
    ["401 on every request", () => json({ title: "Unauthorized" }, 401)],
    ["404 from a missed route", () => json({ title: "Not found" }, 404)],
    ["400 rejecting a valid request", () => json({ title: "Bad" }, 400)],
    ["500", () => json({}, 500)],
  ])("fails the dates step on %s", async (_name, answer) => {
    const { impl, seen } = fakeFetch({ dates: answer, slots: () => json({ data: [] }) });
    const result = await runGuestBookingPath({ base, fetchImpl: impl, now: TODAY });
    expect(result.ok).toBe(false);
    expect(result.failures[0]).toMatch(/dates.*HTTP \d{3}/);
    expect(seen).toHaveLength(1);
  });

  it("fails the slots step on a non-2xx", async () => {
    const { impl } = fakeFetch({
      dates: () => json({ data: [] }),
      slots: () => json({}, 404),
    });
    const result = await runGuestBookingPath({ base, fetchImpl: impl, now: TODAY });
    expect(result.ok).toBe(false);
    expect(result.failures[0]).toMatch(/slots.*HTTP 404/);
  });

  it("fails on an empty body", async () => {
    const { impl } = fakeFetch({
      dates: () => new Response("", { status: 200 }),
      slots: () => json({ data: [] }),
    });
    const result = await runGuestBookingPath({ base, fetchImpl: impl, now: TODAY });
    expect(result.ok).toBe(false);
    expect(result.failures[0]).toMatch(/dates.*empty body/);
  });

  it("fails when the body has no data array", async () => {
    const { impl } = fakeFetch({
      dates: () => json({ data: [] }),
      slots: () => json({ nope: true }),
    });
    const result = await runGuestBookingPath({ base, fetchImpl: impl, now: TODAY });
    expect(result.ok).toBe(false);
    expect(result.failures[0]).toMatch(/slots.*data array/);
  });

  it("fails a hung handler at the timeout", async () => {
    const { impl } = fakeFetch({
      dates: (url) => new Promise(() => void url), // never answers
      slots: () => json({ data: [] }),
    });
    const hung = (url, init) =>
      new Promise((res, rej) => {
        init.signal.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")));
        void impl(url);
      });
    const result = await runGuestBookingPath({
      base,
      fetchImpl: hung,
      now: TODAY,
      timeoutMs: 20,
    });
    expect(result.ok).toBe(false);
    expect(result.failures[0]).toMatch(/dates.*timed out/);
  });

  it("fails when every date in the window is closed", async () => {
    const days = Array.from({ length: 14 }, (_, i) => ({
      date: new Date(TODAY.getTime() + i * 86400000).toISOString().slice(0, 10),
    }));
    const { impl } = fakeFetch({
      dates: () => json({ data: days }),
      slots: () => json({ data: [] }),
    });
    const result = await runGuestBookingPath({ base, fetchImpl: impl, now: TODAY });
    expect(result.ok).toBe(false);
    expect(result.failures[0]).toMatch(/no open date/);
  });

  it("only ever issues GET requests (no booking is created)", async () => {
    const methods = [];
    const impl = async (_url, init) => {
      methods.push(init?.method ?? "GET");
      return json({ data: [] });
    };
    await runGuestBookingPath({ base, fetchImpl: impl, now: TODAY });
    expect(new Set(methods)).toEqual(new Set(["GET"]));
  });
});

describe("synthetic-monitoring.yml", () => {
  const workflow = readFileSync(
    resolve(ROOT, ".github/workflows/synthetic-monitoring.yml"),
    "utf8"
  );

  it("runs the guest booking-path check", () => {
    expect(workflow).toContain("scripts/check-guest-booking-path.mjs");
  });

  it("checks out the script before running it", () => {
    expect(workflow).toMatch(/scripts\/check-guest-booking-path\.mjs/);
    expect(workflow).toMatch(/sparse-checkout:[\s\S]*scripts\/check-guest-booking-path\.mjs/);
  });
});
