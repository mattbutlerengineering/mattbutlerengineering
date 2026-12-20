import type { Page, Route } from "@playwright/test";
import { createProblemDetails } from "@mbe/types";
import { loadFixture } from "./api-mocks.js";
import { atLocal, localDay } from "./local-day.js";

/**
 * Stateful mocks for The Big Table loop (#11815): the guest's event request, the owner's inbox and
 * proposal builder, the public proposal page and the table holds an accepted proposal leaves on the
 * timeline. Layer after `mockApi`: these routes register later, so they win Playwright's
 * last-registered-first routing over the static event-request stubs there.
 *
 * State lives in the closure of one call, so every test (each has its own page) starts clean.
 */

const VENUE_ID = "ven_e2e_001";
const PROPOSAL_ID = "evp_e2e_1";
export const PROPOSAL_TOKEN = "bigtable-e2e-token";
const HOLD_START = "18:00";
const HOLD_END = "23:00";

interface StoredRequest {
  id: string;
  guestName: string;
  guestEmail: string;
  guestPhone: string | null;
  partySize: number;
  requestedDate: string;
  startTime: string | null;
  endTime: string | null;
  occasion: string | null;
  budgetBand: string | null;
  notes: string | null;
  status: "NEW" | "PROPOSED" | "ACCEPTED" | "DECLINED";
  createdAt: string;
}

interface StoredProposal {
  tableIds: string[];
  startTime: string | null;
  endTime: string | null;
  pricePerHeadCents: number | null;
  minimumSpendCents: number | null;
  depositCents: number;
  status: "DRAFT" | "SENT" | "ACCEPTED" | "DECLINED";
}

export interface BigTableMockOptions {
  /** Answer the guest's accept with a 409, as when another booking took one of the tables. */
  readonly acceptConflict?: boolean;
}

export interface BigTableMock {
  /** The tables an accepted proposal holds; empty until accept succeeds. */
  readonly heldTableIds: () => readonly string[];
  /** Every event request the widget posted. */
  readonly requests: () => readonly StoredRequest[];
}

type Json = Record<string, unknown>;

function ok(route: Route, data: unknown, status = 200): Promise<void> {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ data }) });
}

function problem(route: Route, status: number, title: string, detail: string): Promise<void> {
  return route.fulfill({
    status,
    contentType: "application/problem+json",
    body: JSON.stringify(createProblemDetails(status, title, detail)),
  });
}

function body(route: Route): Json {
  return (route.request().postDataJSON() ?? {}) as Json;
}

function fixtureTables(): Array<Json & { id: string }> {
  return (JSON.parse(loadFixture("tables-list")) as { data: Array<Json & { id: string }> }).data;
}

function nullable(value: unknown): number | null {
  return typeof value === "number" ? value : null;
}

export async function mockBigTable(
  page: Page,
  options: BigTableMockOptions = {}
): Promise<BigTableMock> {
  const requests: StoredRequest[] = [];
  let proposal: StoredProposal | null = null;
  let held: string[] = [];

  const setRequestStatus = (status: StoredRequest["status"]): void => {
    const first = requests[0];
    if (first) requests[0] = { ...first, status };
  };

  const seatCount = (): number =>
    fixtureTables()
      .filter((table) => proposal?.tableIds.includes(table.id))
      .reduce((sum, table) => sum + Number(table.capacity), 0);

  const proposalSummary = (): Json => ({
    id: PROPOSAL_ID,
    requestId: requests[0]?.id ?? "",
    tableIds: proposal?.tableIds ?? [],
    seatCount: seatCount(),
    startTime: proposal?.startTime ?? null,
    endTime: proposal?.endTime ?? null,
    pricePerHeadCents: proposal?.pricePerHeadCents ?? null,
    minimumSpendCents: proposal?.minimumSpendCents ?? null,
    depositCents: proposal?.depositCents ?? 0,
    status: proposal?.status ?? "DRAFT",
    createdAt: new Date().toISOString(),
  });

  // Guest: the widget's event request.
  await page.route("**/public/v1/venues/*/event-requests", (route) => {
    const sent = body(route);
    const created: StoredRequest = {
      id: "evr_e2e_big_table",
      guestName: String(sent.guestName),
      guestEmail: String(sent.guestEmail),
      guestPhone: null,
      partySize: Number(sent.partySize),
      requestedDate: String(sent.requestedDate),
      startTime: typeof sent.startTime === "string" ? sent.startTime : null,
      endTime: typeof sent.endTime === "string" ? sent.endTime : null,
      occasion: typeof sent.occasion === "string" ? sent.occasion : null,
      budgetBand: null,
      notes: null,
      status: "NEW",
      createdAt: new Date().toISOString(),
    };
    requests.push(created);
    return ok(route, { id: created.id, status: "NEW" }, 201);
  });

  // Owner: inbox list, count, pipeline and detail read the stored request, empty before one exists.
  await page.route("**/api/v1/event-requests?*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: requests,
        meta: { page: 1, pageSize: 25, total: requests.length },
      }),
    })
  );
  // Detail first: static sibling routes below register later, so they win for `/new-count` & `/pipeline`.
  await page.route(/\/api\/v1\/event-requests\/[^/?]+(\?.*)?$/, (route) =>
    requests[0] ? ok(route, requests[0]) : problem(route, 404, "Not Found", "no request")
  );
  await page.route("**/api/v1/event-requests/new-count*", (route) =>
    ok(route, { count: requests.filter((r) => r.status === "NEW").length })
  );
  await page.route("**/api/v1/event-requests/pipeline*", (route) =>
    ok(route, {
      newCount: requests.filter((r) => r.status === "NEW").length,
      newRevenueCents: 0,
      proposedCount: requests.filter((r) => r.status === "PROPOSED").length,
      proposedRevenueCents: 0,
      acceptedCount: requests.filter((r) => r.status === "ACCEPTED").length,
      acceptedRevenueCents: 0,
      totalRevenueCents: 0,
    })
  );

  // Owner: list proposals (GET), save the draft (POST), then send it (mints the link).
  await page.route(/\/api\/v1\/event-requests\/[^/?]+\/proposals(\?.*)?$/, (route) => {
    if (route.request().method() === "GET") {
      return ok(route, proposal ? [proposalSummary()] : []);
    }
    const sent = body(route);
    proposal = {
      tableIds: Array.isArray(sent.tableIds) ? (sent.tableIds as string[]) : [],
      startTime: typeof sent.startTime === "string" ? sent.startTime : null,
      endTime: typeof sent.endTime === "string" ? sent.endTime : null,
      pricePerHeadCents: nullable(sent.pricePerHeadCents),
      minimumSpendCents: nullable(sent.minimumSpendCents),
      depositCents: nullable(sent.depositCents) ?? 0,
      status: "DRAFT",
    };
    return ok(route, proposalSummary(), 201);
  });
  await page.route(
    /\/api\/v1\/event-requests\/[^/?]+\/proposals\/[^/?]+\/(send|reissue-link)(\?.*)?$/,
    (route) => {
      if (!proposal) return problem(route, 404, "Not Found", "no proposal");
      proposal = { ...proposal, status: "SENT" };
      setRequestStatus("PROPOSED");
      return ok(route, {
        proposal: proposalSummary(),
        link: `http://localhost:3002/hospitality/p/${PROPOSAL_TOKEN}`,
      });
    }
  );

  // Guest: the public proposal, accept and decline.
  await page.route(`**/public/v1/proposals/${PROPOSAL_TOKEN}`, (route) => {
    if (!proposal || proposal.status === "DRAFT") {
      return problem(route, 404, "Not Found", "no proposal");
    }
    const tables = fixtureTables().filter((table) => proposal?.tableIds.includes(table.id));
    return ok(route, {
      venue: { name: "E2E Test Bistro", slug: "e2e-test-bistro", currencyCode: "USD" },
      date: requests[0]?.requestedDate ?? localDay(),
      startTime: proposal.startTime ?? requests[0]?.startTime ?? null,
      endTime: proposal.endTime ?? requests[0]?.endTime ?? null,
      status:
        proposal.status === "ACCEPTED"
          ? "ACCEPTED"
          : proposal.status === "DECLINED"
            ? "DECLINED"
            : "SENT",
      seatCount: seatCount(),
      pricePerHeadCents: proposal.pricePerHeadCents,
      minimumSpendCents: proposal.minimumSpendCents,
      depositCents: proposal.depositCents,
      arrangement: { tableIds: proposal.tableIds },
      floorPlan: null,
      tables: tables.map((table) => ({
        id: table.id,
        name: table.name,
        capacity: table.capacity,
        floorPlanId: table.floorPlanId ?? null,
        shapeMetadata: null,
      })),
    });
  });
  await page.route(`**/public/v1/proposals/${PROPOSAL_TOKEN}/accept`, (route) => {
    if (!proposal) return problem(route, 404, "Not Found", "no proposal");
    if (options.acceptConflict) {
      return problem(route, 409, "Conflict", "A table in this arrangement is already booked");
    }
    proposal = { ...proposal, status: "ACCEPTED" };
    held = [...proposal.tableIds];
    setRequestStatus("ACCEPTED");
    return ok(route, { status: "ACCEPTED" });
  });

  // Timeline: the accepted proposal's linked PENDING reservations, one per held table, on the
  // event day. Nothing else is listed, so a block here is a hold and nothing is held before accept.
  await page.route("**/api/v1/reservations?*", (route) => {
    const template = (JSON.parse(loadFixture("reservations-list")) as { data: Json[] }).data[0];
    const rows = fixtureTables()
      .filter((table) => held.includes(table.id))
      .map((table) => ({
        ...template,
        id: `evh_${table.id}`,
        venueId: VENUE_ID,
        date: localDay(),
        startTime: atLocal(HOLD_START),
        endTime: atLocal(HOLD_END),
        partySize: Number(table.capacity),
        status: "PENDING",
        guestName: requests[0]?.guestName ?? "Event",
        tableId: table.id,
        table,
      }));
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: rows,
        pagination: {
          page: 1,
          limit: 100,
          total: rows.length,
          totalPages: 1,
          hasNext: false,
          hasPrev: false,
        },
      }),
    });
  });

  return {
    heldTableIds: () => held,
    requests: () => requests,
  };
}
