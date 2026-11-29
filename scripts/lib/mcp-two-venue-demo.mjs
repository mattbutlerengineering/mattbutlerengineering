/**
 * Decisions and API calls for the two-venue MCP demo (#10407). The I/O runner
 * is `scripts/mcp-two-venue-demo.mjs`; every network call goes through an
 * injected `fetch` so the flow is testable offline.
 *
 * Production writes are limited to the E2E user's own venues: the two demo
 * venues, one table and a few reservations each, and one READ-ONLY personal
 * access token that the workflow always revokes.
 */

export const TOKEN_NAME = "mcp-two-venue-demo";
const QUESTION = "How's tonight?";

export const DEMO_VENUES = [
  { name: "Demo Venue A", slug: "mcp-demo-venue-a" },
  { name: "Demo Venue B", slug: "mcp-demo-venue-b" },
];

const DEMO_TIMEZONE = "America/Los_Angeles";
const DEMO_PARTIES = [
  { guestName: "Avery Park", partySize: 2, hour: 18 },
  { guestName: "Jordan Lee", partySize: 4, hour: 19 },
  { guestName: "Sam Rivera", partySize: 3, hour: 20 },
];

/** Read-only by construction: no `write` key, so the server defaults to read scope. */
export function buildMintTokenRequest() {
  return { name: TOKEN_NAME, expiresInDays: 1 };
}

/** The demo venues not yet present, matched by name. Empty when both exist. */
export function planVenueCreation(existingVenues) {
  const names = new Set(existingVenues.map((v) => v.name));
  return DEMO_VENUES.filter((demo) => !names.has(demo.name));
}

function buildVenueBody(demo) {
  return {
    name: demo.name,
    slug: demo.slug,
    ianaTimezone: DEMO_TIMEZONE,
    currencyCode: "USD",
  };
}

function buildTableBody(venueId) {
  return { name: "Demo Table 1", capacity: 6, venueId };
}

/** `date` is YYYY-MM-DD in the venue's zone; `offset` is its UTC offset like `-08:00`. */
function buildReservationBodies({ venueId, tableId, date, offset }) {
  return DEMO_PARTIES.map(({ guestName, partySize, hour }) => {
    const at = (h) => `${date}T${String(h).padStart(2, "0")}:00:00${offset}`;
    return {
      venueId,
      tableId,
      date,
      partySize,
      guestName,
      startTime: at(hour),
      endTime: at(hour + 1),
    };
  });
}

/** Today's date and UTC offset in the demo zone, from an instant. */
function localDateAndOffset(now = new Date()) {
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: DEMO_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const zone = new Intl.DateTimeFormat("en-US", {
    timeZone: DEMO_TIMEZONE,
    timeZoneName: "longOffset",
  })
    .formatToParts(now)
    .find((p) => p.type === "timeZoneName")?.value;
  const offset = zone && zone !== "GMT" ? zone.replace("GMT", "") : "+00:00";
  return { date, offset };
}

/** A small JSON client over an injected fetch. Throws on a non-2xx status, never echoing a token. */
export function createClient({ baseUrl, token, fetch: doFetch = fetch }) {
  return async function call(method, path, body, extraHeaders = {}) {
    const response = await doFetch(`${baseUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...extraHeaders,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`${method} ${path} failed with HTTP ${response.status}`);
    }
    return text ? JSON.parse(text) : null;
  };
}

async function seedVenue(call, demo, clock) {
  const { data: venue } = await call("POST", "/api/v1/venues", buildVenueBody(demo));
  const { data: table } = await call("POST", "/api/v1/tables", buildTableBody(venue.id));
  const bodies = buildReservationBodies({
    venueId: venue.id,
    tableId: table.id,
    ...localDateAndOffset(clock()),
  });
  const warnings = [];
  for (const body of bodies) {
    try {
      await call("POST", "/api/v1/reservations", body);
    } catch (err) {
      warnings.push(`${demo.name}: ${err.message}`);
    }
  }
  return { venue, warnings };
}

/** Creates only the missing demo venues; returns the created ids and any seeding warnings. */
export async function ensureDemoVenues(call, { clock = () => new Date() } = {}) {
  const { data: existing } = await call("GET", "/api/v1/venues?limit=100");
  const created = [];
  const warnings = [];
  for (const demo of planVenueCreation(existing)) {
    const seeded = await seedVenue(call, demo, clock);
    created.push(seeded.venue);
    warnings.push(...seeded.warnings);
  }
  return { created, warnings };
}

/** The demo venues as the E2E user sees them now, in demo order. */
async function findDemoVenues(call) {
  const { data } = await call("GET", "/api/v1/venues?limit=100");
  return DEMO_VENUES.map((demo) => data.find((v) => v.name === demo.name)).filter(Boolean);
}

async function mintReadOnlyToken(call) {
  const { data } = await call("POST", "/api/v1/me/tokens", buildMintTokenRequest());
  return data;
}

/** Revokes every token this demo minted, found by name, so a failed run cannot leak one. */
export async function revokeDemoTokens(call) {
  const { data } = await call("GET", "/api/v1/me/tokens");
  const ours = data.filter((t) => t.name === TOKEN_NAME);
  for (const token of ours) {
    await call("DELETE", `/api/v1/me/tokens/${encodeURIComponent(token.id)}`);
  }
  return ours.length;
}

const MCP_HEADERS = { accept: "application/json, text/event-stream" };

async function mcpToolCall(call, id, name, args) {
  const reply = await call(
    "POST",
    "/api/gen/mcp",
    { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } },
    MCP_HEADERS
  );
  return reply?.result ?? reply;
}

/** Asks "how's tonight?" of one venue through the MCP tools; returns a transcript entry. */
async function askTonight(call, venue, id) {
  const reservations = await mcpToolCall(call, id, "list_today_reservations", {
    venueId: venue.id,
  });
  return {
    venue: venue.name,
    question: QUESTION,
    tool: "list_today_reservations",
    answer: reservations,
  };
}

/** The whole demo: seed, mint, ask per venue. The caller revokes in an always-run step. */
export async function runDemo({ userCall, makeMcpCall, clock }) {
  const seeded = await ensureDemoVenues(userCall, { clock });
  const venues = await findDemoVenues(userCall);
  if (venues.length < DEMO_VENUES.length) throw new Error("demo venues are missing after seeding");
  const minted = await mintReadOnlyToken(userCall);
  const mcpCall = makeMcpCall(minted.token);
  const entries = [];
  for (const [index, venue] of venues.entries()) {
    entries.push(await askTonight(mcpCall, venue, index + 1));
  }
  return {
    question: QUESTION,
    entries,
    createdVenues: seeded.created.length,
    warnings: seeded.warnings,
  };
}
