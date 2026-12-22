import type { Page } from "@playwright/test";
import { loadFixture } from "./api-mocks.js";

/**
 * A stateful mock of the availability endpoints for the day-draft specs. It keeps the config
 * version the way the server does: a save made against an older version is refused as
 * `version-conflict`, so a Manager who saves twice from one draft shows up as a 409 here.
 */

const DINNER = { opensAt: 1020, lastSeatingAt: 1260, closesAt: 1380 };

export interface PutBody {
  expectedVersion: number;
  changes?: {
    upsert?: {
      dateExceptions?: Array<{ id: string; startsOn?: string }>;
      availabilityBlocks?: Array<{ id: string; startsOn?: string }>;
    };
  };
}

export interface PutRecord {
  expected: number;
  status: number;
}

export interface AvailabilityMock {
  version: number;
  configReads: number;
  /** Reads of the config answer 500 while this is set. */
  failReads: boolean;
  /** Reads of the config answer this version while it is set: a replica behind the writes. */
  readVersion: number | null;
  /** Reads of the config wait from here until `releaseReads`: a slow reload, without a race. */
  holdReads(): void;
  releaseReads(): void;
  /** Every save's body, in order. */
  readonly bodies: PutBody[];
  /** Every save, in order, with the version it was checked against and how it ended. */
  readonly puts: PutRecord[];
  /** Reverts (Undo) received. */
  reverts: number;
  /** The next save answers this instead of being applied. */
  nextPut: { status: number; code: string; extra?: object } | null;
  /** Someone else saves: the version moves on and the next save here is refused. */
  colleague(summary?: string): void;
}

function between(from: string, to: string): string[] {
  const out: string[] = [];
  for (
    let d = new Date(`${from}T00:00:00Z`);
    d <= new Date(`${to}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1)
  ) {
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export async function mockAvailability(
  page: Page,
  options: { weekdays?: number[]; rules?: unknown[] } = {}
): Promise<AvailabilityMock> {
  const venues = JSON.parse(loadFixture("venues-list")) as { data: Array<{ id: string }> };
  const base = `**/api/v1/venues/${String(venues.data[0]?.id)}`;
  const json = (data: unknown) => ({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ data }),
  });
  const problem = (status: number, code: string, extra: object = {}) => ({
    status,
    contentType: "application/problem+json",
    body: JSON.stringify({
      type: "about:blank",
      title: code,
      status,
      detail: "Server said no.",
      code,
      ...extra,
    }),
  });
  let winner = {
    id: "chg-0",
    actorId: "auth0|ana",
    at: new Date().toISOString(),
    kind: "config",
    summary: "Dinner closes at 10:00 PM",
  };
  /** Every change a colleague made, with the version it produced: what a 409 names. */
  const history: Array<{ version: number; change: typeof winner }> = [];
  let readsHeld: Promise<void> = Promise.resolve();
  let releaseHeld: () => void = () => undefined;
  const mock: AvailabilityMock = {
    version: 7,
    configReads: 0,
    failReads: false,
    readVersion: null,
    holdReads() {
      readsHeld = new Promise((resolve) => {
        releaseHeld = resolve;
      });
    },
    releaseReads() {
      releaseHeld();
      readsHeld = Promise.resolve();
    },
    bodies: [],
    puts: [],
    reverts: 0,
    nextPut: null,
    colleague(summary = "Dinner closes at 10:00 PM") {
      mock.version += 1;
      winner = { ...winner, id: `chg-${mock.version}`, summary };
      history.push({ version: mock.version, change: winner });
    },
  };
  let exceptions: unknown[] = options.rules ?? [];
  let blocks: unknown[] = [];

  await page.route(`${base}/availability/v2/config`, async (route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON() as PutBody;
      mock.bodies.push(body);
      const record: PutRecord = { expected: body.expectedVersion, status: 0 };
      mock.puts.push(record);
      if (mock.nextPut) {
        const refused = mock.nextPut;
        mock.nextPut = null;
        record.status = refused.status;
        return route.fulfill(problem(refused.status, refused.code, refused.extra));
      }
      if (body.expectedVersion !== mock.version) {
        record.status = 409;
        return route.fulfill(
          problem(409, "version-conflict", {
            winningChange: winner,
            currentVersion: mock.version,
            changesSince: {
              total: mock.version - body.expectedVersion,
              changes: history
                .filter((h) => h.version > body.expectedVersion)
                .map((h) => h.change)
                .reverse(),
            },
          })
        );
      }
      const upsertedExceptions = body.changes?.upsert?.dateExceptions ?? [];
      exceptions = [
        ...exceptions.filter(
          (r) => !upsertedExceptions.some((u) => u.id === (r as { id: string }).id)
        ),
        ...upsertedExceptions,
      ];
      const upsertedBlocks = body.changes?.upsert?.availabilityBlocks ?? [];
      blocks = [
        ...blocks.filter((r) => !upsertedBlocks.some((u) => u.id === (r as { id: string }).id)),
        ...upsertedBlocks,
      ];
      mock.version += 1;
      record.status = 200;
      return route.fulfill(json({ version: mock.version, changeId: `chg-${mock.version}` }));
    }
    mock.configReads += 1;
    await readsHeld;
    if (mock.failReads) return route.fulfill(problem(500, "internal"));
    return route.fulfill(
      json({
        config: {
          venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
          weeklySchedules: [{ id: "regular", name: "Regular week", isDefault: true }],
          weeklyScheduleServices: (options.weekdays ?? [0, 1, 2, 3, 4, 5, 6]).map((weekday) => ({
            id: `wss-dinner-${weekday}`,
            weeklyScheduleId: "regular",
            venueServiceId: "vs-dinner",
            weekday,
            ...DINNER,
            seating: { version: 1, interval: 15 },
            bookingTypes: ["online", "phone"],
          })),
          dateExceptions: exceptions,
          availabilityBlocks: blocks,
          availabilityBlockTables: [],
        },
        version: mock.readVersion ?? mock.version,
        source: "rows",
      })
    );
  });
  const open = options.weekdays ?? [0, 1, 2, 3, 4, 5, 6];
  const isOpenOn = (serviceDate: string) =>
    open.includes(new Date(`${serviceDate}T00:00:00Z`).getUTCDay());
  /** The calendar cell `/availability/days` and the focus day of `/availability/preview` share. */
  const dayCell = (serviceDate: string) => {
    const isOpen = isOpenOn(serviceDate);
    return {
      serviceDate,
      label: isOpen ? "Regular week" : "Closed",
      scheduleId: isOpen ? "regular" : null,
      serviceCount: isOpen ? 1 : 0,
      closures: [],
      bookingOpen: { online: isOpen, phone: isOpen, waitlist: isOpen },
    };
  };

  await page.route(`${base}/availability/days*`, (route) => {
    const url = new URL(route.request().url());
    const days = between(url.searchParams.get("from")!, url.searchParams.get("to")!).map(dayCell);
    return route.fulfill(json(days));
  });
  // No test here drafts a change that moves added/removed times or strands a booking, so a
  // no-op diff over the current config is a fine stand-in for the real preview — unlike the
  // blind 500 this route used to answer, which `AvailabilityGuestPreview` renders for real
  // whenever the editor is open, and whose literal "Server said no." detail text is exactly
  // what Sentry read as a production reservations-service 500 (#8280). There was no such bug.
  const previewHandler = (route: Parameters<Parameters<Page["route"]>[1]>[0]) => {
    const body = route.request().postDataJSON() as { focusDate: string };
    const days = between(body.focusDate, addDays(body.focusDate, 29)).map((serviceDate) => ({
      serviceDate,
      added: [] as number[],
      removed: [] as number[],
    }));
    return route.fulfill(
      json({
        version: mock.version,
        days,
        focusDay: dayCell(body.focusDate),
        stranded: { total: 0, offset: 0, items: [] },
      })
    );
  };
  await page.route(`${base}/availability/preview*`, previewHandler);
  await page.route(`${base}/availability/v2/preview*`, previewHandler);
  await page.route("**/availability/changes/*/revert", (route) => {
    mock.reverts += 1;
    mock.version += 1;
    return route.fulfill(json({ version: mock.version, changeId: `chg-${mock.version}` }));
  });
  return mock;
}
