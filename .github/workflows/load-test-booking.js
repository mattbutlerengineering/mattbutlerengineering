// Booking surge load test (#15067). Runs against a locally booted reservations API only; how to run
// it is in load-test-booking.yml.
import http from "k6/http";
import { check } from "k6";
import exec from "k6/execution";
import { Counter, Trend } from "k6/metrics";
import { CONTROL_VENUE, SURGE_VENUE, isLocalUrl } from "../../scripts/load-test-booking-shared.mjs";

const BASE_URL = __ENV.BASE_URL || "http://localhost:3004";
const DATE = __ENV.DATE;
if (!isLocalUrl(BASE_URL)) {
  throw new Error("BASE_URL must be localhost: this test never runs against a deployed service");
}
if (!DATE) throw new Error("DATE (YYYY-MM-DD, the date the venues were seeded for) is required");

const SURGE_TIME = "18:00";
// Both fit inside the venue's hours and do not overlap, so the control trickle never runs out.
const CONTROL_TIMES = ["17:00", "19:00"];
// Overlaps neither 19:00 nor the surge venue; only the limiter probe books it.
const LIMITER_TIME = "20:30";
const MAX_ACTIVE_HOLDS = 3;

const STATUSES = ["200", "201", "409", "422", "429", "5xx", "other"];
const GROUPS = ["surge", "control"];

const bookings = Object.fromEntries(GROUPS.map((g) => [g, new Counter(`${g}_bookings`)]));
const latency = Object.fromEntries(GROUPS.map((g) => [g, new Trend(`${g}_latency`, true)]));
const statuses = Object.fromEntries(
  GROUPS.map((g) => [
    g,
    Object.fromEntries(STATUSES.map((s) => [s, new Counter(`${g}_status_${s}`)])),
  ])
);

export const options = {
  // A redirect could leave this machine.
  maxRedirects: 0,
  scenarios: {
    surge: { executor: "constant-vus", vus: 50, duration: "30s", exec: "surge" },
    control: {
      executor: "constant-arrival-rate",
      rate: 1,
      timeUnit: "1s",
      duration: "30s",
      preAllocatedVUs: 5,
      maxVUs: 30,
      exec: "control",
    },
    limiter: {
      executor: "per-vu-iterations",
      vus: 1,
      iterations: 1,
      startTime: "35s",
      exec: "limiter",
    },
  },
  // The latency limits are about twice the baseline in load-test-booking.yml.
  thresholds: {
    surge_bookings: ["count>0", `count<=${SURGE_VENUE.tables}`],
    control_bookings: ["count>0"],
    surge_status_5xx: ["count==0"],
    control_status_5xx: ["count==0"],
    surge_latency: ["p(95)<5000"],
    control_latency: ["p(95)<4000"],
    "checks{scenario:limiter}": ["rate==1"],
  },
};

/** A client address of its own, so the per-IP limiter does not stand in for the booking path. */
function clientIp(network) {
  const n = exec.scenario.iterationInTest;
  return `${network}.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
}

function statusKey(status) {
  if (status >= 500) return "5xx";
  return STATUSES.includes(String(status)) ? String(status) : "other";
}

let loggedFailures = 0;

function record(group, response) {
  latency[group].add(response.timings.duration);
  statuses[group][statusKey(response.status)].add(1);
  // What a guest sees when the database pool wait expires (status 0 is a dropped request).
  if ((response.status >= 500 || response.status === 0) && loggedFailures < 2) {
    loggedFailures += 1;
    console.warn(`${group} ${response.status}: ${String(response.body).slice(0, 300)}`);
  }
}

function venueUrl(venue, path) {
  return `${BASE_URL}/public/v1/venues/${venue.slug}${path}`;
}

function createHold(venue, time, ip) {
  return http.post(
    venueUrl(venue, "/holds"),
    JSON.stringify({ date: DATE, startTime: `${DATE}T${time}:00.000Z`, partySize: 2 }),
    { headers: { "Content-Type": "application/json", "X-Forwarded-For": ip } }
  );
}

/** One guest: hold a table, and confirm it if the hold was given. */
function book(group, venue, time, ip) {
  const held = createHold(venue, time, ip);
  record(group, held);
  if (held.status !== 201) return;
  const hold = held.json("data");
  const confirmed = http.post(
    venueUrl(venue, `/holds/${hold.id}/confirm`),
    JSON.stringify({ guestName: "Load Guest", guestEmail: `guest-${hold.id}@example.com` }),
    {
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": ip,
        "x-session-id": hold.sessionId,
      },
    }
  );
  record(group, confirmed);
  if (confirmed.status === 201) bookings[group].add(1);
}

export function surge() {
  book("surge", SURGE_VENUE, SURGE_TIME, clientIp(10));
}

export function control() {
  const ip = clientIp(11);
  const listed = http.get(venueUrl(CONTROL_VENUE, `/availability?date=${DATE}&partySize=2`), {
    headers: { "X-Forwarded-For": ip },
  });
  record("control", listed);
  const time = CONTROL_TIMES[exec.scenario.iterationInTest % CONTROL_TIMES.length];
  book("control", CONTROL_VENUE, time, ip);
}

/** One shared address: three holds are given, the fourth is refused. */
export function limiter() {
  const ip = "12.0.0.1";
  for (let n = 1; n <= MAX_ACTIVE_HOLDS; n += 1) {
    check(createHold(CONTROL_VENUE, LIMITER_TIME, ip), {
      "hold within the cap is given": (r) => r.status === 201,
    });
  }
  check(createHold(CONTROL_VENUE, LIMITER_TIME, ip), {
    "fourth hold from one address is 429 Too Many Holds": (r) =>
      r.status === 429 && r.json("title") === "Too Many Holds",
  });
}

export function handleSummary(data) {
  const value = (name, key) => data.metrics[name]?.values[key] ?? 0;
  const report = Object.fromEntries(
    GROUPS.map((group) => [
      group,
      {
        bookings: value(`${group}_bookings`, "count"),
        tables: group === "surge" ? SURGE_VENUE.tables : CONTROL_VENUE.tables,
        p95Ms: Math.round(value(`${group}_latency`, "p(95)")),
        statuses: Object.fromEntries(
          STATUSES.map((s) => [s, value(`${group}_status_${s}`, "count")])
        ),
      },
    ])
  );
  const rows = GROUPS.map((group) => {
    const { bookings: booked, tables, p95Ms, statuses: codes } = report[group];
    return `| ${group} | ${booked} | ${tables} | ${codes["409"]} | ${codes["429"]} | ${codes["5xx"]} | ${p95Ms} |`;
  });
  const limiterRate = value("checks{scenario:limiter}", "rate");
  const text = [
    "| venue | bookings | tables | 409 | 429 | 5xx | p95 ms |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
    "",
    `status codes: ${JSON.stringify({ surge: report.surge.statuses, control: report.control.statuses })}`,
    `shared-address limiter checks passed: ${Math.round(limiterRate * 100)}%`,
    "",
  ].join("\n");
  return {
    stdout: text,
    "booking-summary.md": text,
    "booking-summary.json": JSON.stringify(report, null, 2),
  };
}
