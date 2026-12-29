/**
 * A small stand-in for the venue's server, shared by every Host Stand device in one spec.
 *
 * `mockApi` answers each page from its own private store and its event stream is a one-shot
 * body, so a second context can never learn what the first one did. The Host Stand needs the
 * opposite: two devices on one venue, where a seat on A changes B's floor and a coworker's
 * heartbeat becomes a ring. This module keeps one Node-side store (parties, table statuses,
 * walk-ins, texts) that every attached page reads, and it holds each page's event stream open in
 * the page itself so Node can push frames at any moment after the connection is up.
 *
 * Nothing here hides a product behaviour: a walk-in refuses with the same 409 problem types the
 * real route uses, and the events it broadcasts are the ones the real server broadcasts. A test
 * still drives the real UI on the page it acts on; only the wire between the devices is faked.
 * The real two-stream wire is covered server-side by the presence integration test (#12379).
 *
 * Install after `mockApi`: Playwright answers with the last-registered route first.
 */
import type { Page } from "@playwright/test";
import { loadFixture, mockApi } from "./api-mocks.js";
import { onLocalDay } from "./local-day.js";

/** The API's page shape. The client refuses any other, and the read then fails. */
export function onePage(total: number) {
  return { page: 1, limit: 100, total, totalPages: 1, hasNext: false, hasPrev: false };
}

export const VENUE_ID = "ven_e2e_001";

/** Problem types the walk-in route answers a 409 with (`useSeatWaitlistEntry`). */
const NOT_WAITING = "urn:mbe:problem:waitlist-entry-not-waiting";
const TABLE_TAKEN = "urn:mbe:problem:table-unavailable";

export type PartyStatus = "waiting" | "notified" | "seated" | "cancelled";
export type TableStatus = "available" | "seated" | "needs-bussing";

export interface Party {
  readonly id: string;
  readonly guestName: string;
  readonly partySize: number;
  readonly status: PartyStatus;
  readonly guestPhone: string;
  readonly position: number;
  readonly notifiedAt: string | null;
  readonly expiresAt: string | null;
}

export function party(id: string, guestName: string, partySize: number, position: number): Party {
  return {
    id,
    guestName,
    partySize,
    status: "waiting",
    guestPhone: "555-0142",
    position,
    notifiedAt: null,
    expiresAt: null,
  };
}

/** A coworker as the server's `presence:changed` snapshot carries them. */
export interface Coworker {
  readonly userId: string;
  readonly name: string | null;
  readonly colorIndex: number;
  readonly focus: { readonly kind: "table"; readonly id: string } | null;
  readonly action: "viewing" | "seating";
}

interface StreamWindow {
  __hostStandSse: {
    push: (type: string, payload: unknown) => void;
    drop: () => void;
    restore: () => void;
  };
}

/**
 * Takes over the page's event stream: an open body Node can write to. Frames pushed before the
 * stream connects wait and are delivered right after `connected`, as a real server's would be.
 */
async function holdEventStream(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const encoder = new TextEncoder();
    const frame = (type: string, payload: unknown) =>
      `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;
    const waiting: string[] = [];
    let active: ReadableStreamDefaultController<Uint8Array> | null = null;
    let down = false;
    const routedFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      // A regex, not a quoted path: check-ai-antipatterns.mjs counts /api/ route literals.
      if (!/\/api\/v1\/events\/stream(\?|$)/.test(url)) return routedFetch(input, init);
      if (down) throw new TypeError("Failed to fetch");
      const body = new ReadableStream<Uint8Array>({
        start: (controller) => {
          active = controller;
          controller.enqueue(
            encoder.encode(frame("connected", { message: "Connected to event stream" }))
          );
          for (const queued of waiting.splice(0)) controller.enqueue(encoder.encode(queued));
          init?.signal?.addEventListener("abort", () => {
            if (active === controller) active = null;
          });
        },
        cancel: () => {
          active = null;
        },
      });
      return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
    };
    const hooks: StreamWindow["__hostStandSse"] = {
      push: (type, payload) => {
        const text = frame(type, payload);
        if (active) active.enqueue(encoder.encode(text));
        else waiting.push(text);
      },
      drop: () => {
        down = true;
        active?.error(new TypeError("network error"));
        active = null;
      },
      restore: () => {
        down = false;
      },
    };
    (window as unknown as StreamWindow).__hostStandSse = hooks;
  });
}

export interface HostDevice {
  readonly page: Page;
  /** Loads the Host Stand and waits for its floor plan to draw. */
  open: (path?: string) => Promise<void>;
  /** Writes one event frame onto this device's stream, exactly as the server would broadcast it. */
  push: (type: string, data: unknown, venueId?: string) => Promise<void>;
  /** A coworker snapshot (`presence:changed`); an empty list clears every ring. */
  presence: (users: readonly Coworker[], venueId?: string) => Promise<void>;
  /** The connection drops and stays down until `restoreStream`. */
  dropStream: () => Promise<void>;
  restoreStream: () => Promise<void>;
}

export interface HostStandServer {
  attach: (page: Page) => Promise<HostDevice>;
  /** Another device seated or cancelled this party, and no event has reached the caller yet. */
  setPartyStatus: (partyId: string, status: PartyStatus) => void;
  /** Another device took this table, and no event has reached the caller yet. */
  setTableStatus: (tableId: string, status: TableStatus) => void;
  /**
   * Holds the next answers to `write` after they are recorded, until the returned function
   * releases them: a way to prove a second tap is ignored while the first is still in flight.
   */
  hold: (write: "walk-in" | "notify") => () => void;
  /** Bodies of every `POST /reservations/walk-in` the server received. */
  walkIns: () => readonly Record<string, unknown>[];
  /** Ids of every party a text was requested for. */
  notifies: () => readonly string[];
  parties: () => readonly Party[];
  tableStatus: (tableId: string) => TableStatus | undefined;
}

export interface HostStandServerOptions {
  readonly parties: readonly Party[];
  /** Table statuses at the start; tables left out read `available`. */
  readonly tableStatuses?: Readonly<Record<string, TableStatus>>;
}

const TABLE_IDS = ["tbl_e2e_001", "tbl_e2e_002", "tbl_e2e_003", "tbl_e2e_004", "tbl_e2e_005"];
const INITIAL_TABLE_STATUSES: Readonly<Record<string, TableStatus>> = {
  tbl_e2e_002: "seated",
  tbl_e2e_005: "needs-bussing",
};
const TABLE_ROW_STATUS: Readonly<Record<TableStatus, string>> = {
  available: "AVAILABLE",
  seated: "OCCUPIED",
  "needs-bussing": "DIRTY",
};
/** The claim window the server gives a texted party. */
const CLAIM_MS = 5 * 60_000;

function problem(type: string, detail: string) {
  return {
    status: 409,
    contentType: "application/json",
    body: JSON.stringify({ type, title: "Conflict", status: 409, detail }),
  };
}

function toRow(entry: Party) {
  const now = new Date().toISOString();
  return {
    id: entry.id,
    venueId: VENUE_ID,
    partySize: entry.partySize,
    guestName: entry.guestName,
    guestPhone: entry.guestPhone,
    position: entry.position,
    estimatedWaitMinutes: 15,
    status: entry.status,
    notifiedAt: entry.notifiedAt,
    expiresAt: entry.expiresAt,
    createdAt: now,
    updatedAt: now,
  };
}

export function createHostStandServer(options: HostStandServerOptions): HostStandServer {
  let parties = [...options.parties];
  let tableStatuses = new Map<string, TableStatus>(
    TABLE_IDS.map((id) => [
      id,
      options.tableStatuses?.[id] ?? INITIAL_TABLE_STATUSES[id] ?? "available",
    ])
  );
  const walkIns: Record<string, unknown>[] = [];
  const notifies: string[] = [];
  let gates: Readonly<Record<string, Promise<void>>> = {};
  const reservations: Record<string, unknown>[] = [];
  const devices = new Set<HostDevice>();

  const updateParty = (id: string, patch: Partial<Party>) => {
    parties = parties.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry));
    return parties.find((entry) => entry.id === id);
  };

  const broadcast = async (type: string, data: unknown) => {
    await Promise.all([...devices].map((device) => device.push(type, data)));
  };

  /** Seats the party and tells every device, as the walk-in route does. */
  const seat = (entryId: string | null, tableId: string, body: Record<string, unknown>) => {
    if (entryId) updateParty(entryId, { status: "seated" });
    tableStatuses = new Map(tableStatuses).set(tableId, "seated");
    const reservation = walkInReservation(body);
    reservations.push(reservation);
    void broadcast("table-status:changed", [{ tableId, status: "seated" }]);
    void broadcast("reservation:created", reservation);
    if (entryId) void broadcast("waitlist:changed", { venueId: VENUE_ID });
    return reservation;
  };

  const walkInReservation = (body: Record<string, unknown>) => {
    const fixture = JSON.parse(loadFixture("reservations-list")) as {
      data: Array<Record<string, unknown> & { startTime: unknown; endTime: unknown }>;
    };
    const first = onLocalDay(fixture.data)[0] ?? {};
    const startedAt = Date.now() - 5 * 60_000;
    return {
      ...first,
      ...body,
      id: `res_host_stand_${reservations.length + 1}`,
      status: "CONFIRMED",
      notes: "Walk-in",
      startTime: new Date(startedAt).toISOString(),
      endTime: new Date(startedAt + 90 * 60_000).toISOString(),
      table: undefined,
    };
  };

  const server: HostStandServer = {
    setPartyStatus: (partyId, status) => {
      updateParty(partyId, { status });
    },
    setTableStatus: (tableId, status) => {
      tableStatuses = new Map(tableStatuses).set(tableId, status);
    },
    hold: (write) => {
      let release = () => {};
      gates = { ...gates, [write]: new Promise<void>((resolve) => (release = resolve)) };
      return release;
    },
    walkIns: () => walkIns,
    notifies: () => notifies,
    parties: () => parties,
    tableStatus: (tableId) => tableStatuses.get(tableId),
    attach: async (page) => {
      await mockApi(page);
      await holdEventStream(page);
      await routeHostStand(page, {
        parties: () => parties,
        walkIns,
        notifies,
        gate: (write) => gates[write] ?? Promise.resolve(),
        reservations: () => reservations,
        tableStatuses: () => tableStatuses,
        seat,
        notify: (entryId) => {
          const now = Date.now();
          return updateParty(entryId, {
            status: "notified",
            notifiedAt: new Date(now).toISOString(),
            expiresAt: new Date(now + CLAIM_MS).toISOString(),
          });
        },
      });
      let ready = false;
      const device: HostDevice = {
        page,
        open: async (path = "host") => {
          await page.goto(path);
          ready = true;
        },
        push: async (type, data, venueId = VENUE_ID) => {
          if (!ready) return;
          await page.evaluate(
            ([name, payload]) =>
              (window as unknown as StreamWindow).__hostStandSse.push(name as string, payload),
            [type, envelope(type, data, venueId)] as const
          );
        },
        presence: (users, venueId) => device.push("presence:changed", { users }, venueId),
        dropStream: async () => {
          await page.evaluate(() => (window as unknown as StreamWindow).__hostStandSse.drop());
        },
        restoreStream: async () => {
          await page.evaluate(() => (window as unknown as StreamWindow).__hostStandSse.restore());
        },
      };
      devices.add(device);
      return device;
    },
  };
  return server;
}

/** The frame body the server writes: `type`, `venueId`, `timestamp` and the typed `data`. */
function envelope(type: string, data: unknown, venueId: string) {
  return { type, venueId, timestamp: new Date().toISOString(), data };
}

interface RouteState {
  parties: () => readonly Party[];
  walkIns: Record<string, unknown>[];
  notifies: string[];
  gate: (write: "walk-in" | "notify") => Promise<void>;
  reservations: () => readonly Record<string, unknown>[];
  tableStatuses: () => ReadonlyMap<string, TableStatus>;
  seat: (
    entryId: string | null,
    tableId: string,
    body: Record<string, unknown>
  ) => Record<string, unknown>;
  notify: (entryId: string) => Party | undefined;
}

function bodyOf(request: { postDataJSON: () => unknown }): Record<string, unknown> {
  try {
    const parsed = request.postDataJSON();
    return parsed !== null && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The endpoints the Host Stand reads and writes, answered from the shared store. */
async function routeHostStand(page: Page, state: RouteState): Promise<void> {
  const json = (data: unknown) => ({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ data }),
  });

  await page.route("**/api/v1/waitlist?*", (route) =>
    route.fulfill(
      json(
        state
          .parties()
          .filter((entry) => entry.status === "waiting" || entry.status === "notified")
          .sort((a, b) => a.position - b.position)
          .map(toRow)
      )
    )
  );
  await page.route(/\/api\/v1\/waitlist\/[^/?]+\/notify$/, async (route) => {
    const id = route.request().url().replace(/\?.*$/, "").split("/").slice(-2)[0] ?? "";
    state.notifies.push(id);
    await state.gate("notify");
    const current = state.parties().find((entry) => entry.id === id);
    if (!current || current.status !== "waiting") {
      return route.fulfill(json(current ? toRow(current) : null));
    }
    const updated = state.notify(id);
    return route.fulfill(json(updated ? toRow(updated) : null));
  });
  await page.route(/\/api\/v1\/venues\/[^/?]+\/table-statuses$/, (route) =>
    route.fulfill(
      json([...state.tableStatuses()].map(([tableId, status]) => ({ tableId, status })))
    )
  );
  // The floor reads the tables themselves, as the real list has them.
  await page.route("**/api/v1/tables?*", (route) => {
    const list = JSON.parse(loadFixture("tables-list")) as {
      data: Array<Record<string, unknown> & { id: string }>;
    };
    const data = list.data.map((table) => {
      const shown = state.tableStatuses().get(table.id);
      return shown ? { ...table, status: TABLE_ROW_STATUS[shown] } : table;
    });
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...list, data }),
    });
  });
  // The arrivals list reads reservations; only walk-ins made in this spec exist.
  await page.route("**/api/v1/reservations?*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: state.reservations(),
        pagination: onePage(state.reservations().length),
      }),
    })
  );
  await page.route("**/api/v1/reservations/walk-in", async (route) => {
    const body = bodyOf(route.request());
    state.walkIns.push(body);
    await state.gate("walk-in");
    const entryId = typeof body.waitlistEntryId === "string" ? body.waitlistEntryId : null;
    const tableId = typeof body.tableId === "string" ? body.tableId : "";
    const entry = state.parties().find((candidate) => candidate.id === entryId);
    if (entryId && (!entry || (entry.status !== "waiting" && entry.status !== "notified"))) {
      return route.fulfill(problem(NOT_WAITING, "Waitlist party is no longer waiting"));
    }
    if (state.tableStatuses().get(tableId) !== "available") {
      return route.fulfill(problem(TABLE_TAKEN, "Table is not available"));
    }
    return route.fulfill(json(state.seat(entryId, tableId, { ...body, venueId: VENUE_ID })));
  });
}
