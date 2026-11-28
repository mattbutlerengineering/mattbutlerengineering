#!/usr/bin/env node
/**
 * scripts/check-guest-booking-path.mjs
 *
 * Synthetic guest booking-path check (#10255). Makes the two read-only requests
 * a guest's booking page makes against the public demo venue: the closed-dates
 * listing, then the slots for the first open date. Fails on any non-2xx, an
 * empty or malformed body, or a request over the timeout.
 *
 * Why: service health reads 5xx only (#10254), so a 401 on every request, a
 * route that stops matching (404) or a validation regression (400) reads `ok`,
 * and a hung handler records nothing. Only a real request from outside sees them.
 *
 * Read-only: GET requests against the demo venue, never a booking, never a
 * real customer venue.
 *
 * Usage: node scripts/check-guest-booking-path.mjs [--base <url>] [--timeout <ms>]
 * Exits 1 on any failure; prints one JSON line.
 */

import { fileURLToPath } from "node:url";

export const DEMO_VENUE_SLUG = "demo-bistro";
const DEFAULT_BASE = "https://api.mattbutlerengineering.com";
const DEFAULT_TIMEOUT_MS = 10000;
const WINDOW_DAYS = 14;
const PARTY_SIZE = 2;
const DAY_MS = 86400000;

const isoDate = (date) => date.toISOString().slice(0, 10);

/** First date of `windowDays` starting at `from` that is not in the closed list, else null. */
export function pickOpenDate(from, windowDays, closedDates) {
  const closed = new Set(closedDates.map((d) => d.date));
  const start = new Date(`${from}T00:00:00Z`).getTime();
  for (let i = 0; i < windowDays; i++) {
    const date = isoDate(new Date(start + i * DAY_MS));
    if (!closed.has(date)) return date;
  }
  return null;
}

/** One GET; returns { data } on success or { failure } naming the step and reason. */
async function getJson(step, url, fetchImpl, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: controller.signal,
    });
    if (response.status < 200 || response.status >= 300) {
      return { failure: `${step}: HTTP ${response.status}` };
    }
    const text = await response.text();
    if (text.trim() === "") return { failure: `${step}: empty body` };
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return { failure: `${step}: body is not JSON` };
    }
    if (!body || !Array.isArray(body.data)) {
      return { failure: `${step}: body has no data array` };
    }
    return { data: body.data };
  } catch (error) {
    if (controller.signal.aborted) return { failure: `${step}: timed out after ${timeoutMs}ms` };
    return { failure: `${step}: ${error instanceof Error ? error.message : String(error)}` };
  } finally {
    clearTimeout(timer);
  }
}

export async function runGuestBookingPath({
  base = DEFAULT_BASE,
  slug = DEMO_VENUE_SLUG,
  fetchImpl = fetch,
  now = new Date(),
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const venue = `${base}/public/v1/venues/${encodeURIComponent(slug)}`;
  const from = isoDate(now);
  const to = isoDate(new Date(now.getTime() + (WINDOW_DAYS - 1) * DAY_MS));

  const dates = await getJson(
    "dates",
    `${venue}/availability/dates?from=${from}&to=${to}`,
    fetchImpl,
    timeoutMs
  );
  if (dates.failure) return { ok: false, failures: [dates.failure] };

  const date = pickOpenDate(from, WINDOW_DAYS, dates.data);
  if (date === null) {
    return { ok: false, failures: [`dates: no open date in the next ${WINDOW_DAYS} days`] };
  }

  const slots = await getJson(
    "slots",
    `${venue}/availability?date=${date}&partySize=${PARTY_SIZE}`,
    fetchImpl,
    timeoutMs
  );
  if (slots.failure) return { ok: false, failures: [slots.failure] };

  return { ok: true, failures: [], date, slotCount: slots.data.length };
}

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : process.argv[i + 1];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = await runGuestBookingPath({
    base: arg("--base", DEFAULT_BASE),
    timeoutMs: Number(arg("--timeout", DEFAULT_TIMEOUT_MS)),
  });
  console.info(JSON.stringify(result));
  process.exit(result.ok ? 0 : 1);
}
