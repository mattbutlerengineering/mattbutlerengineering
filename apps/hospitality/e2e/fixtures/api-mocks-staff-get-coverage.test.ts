import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { z } from "zod";
import { createApiClient } from "@mbe/api-client";
import * as mbeTypes from "@mbe/types";
import {
  TimeUpgradeChangeSummarySchema,
  TimeUpgradePilotReportSchema,
  VenueTimeUpgradeSettingsSchema,
} from "@mbe/types/schemas";
import { mockApi } from "../api-mocks.js";

const HOSPITALITY_SRC_DIR = join(import.meta.dirname, "..", "..", "src");
const BASE_URL = "http://localhost:3002";
const PLACEHOLDER = "e2e_id";

/**
 * Staff GET endpoints intentionally left out of the shared `mockApi` defaults
 * because each is mounted only by the single-page spec(s) that exercise it.
 *
 * This list is a ratchet: every entry must still be called by
 * `apps/hospitality/src/` AND still unmocked by `mockApi`. When a default mock
 * is added to `e2e/api-mocks.ts`, remove the entry here.
 */
const SPEC_OWNED_STAFF_GET_ENDPOINTS: Readonly<Record<string, string>> = {
  "availability.listChanges":
    "mounted by e2e/helpers/shared-config-mock.ts and e2e/helpers/empty-venue-mock.ts",
  "availability.traceDay":
    "mounted by e2e/availability-explain-day.spec.ts and e2e/availability-walk.spec.ts",
  "availability.walkRequest": "mounted by mockWalk() helper and e2e/availability-walk.spec.ts",
  "briefing.list": "documented in e2e/briefing.spec.ts as intentionally spec-owned",
  "reservations.getEndOfServiceSummary":
    "mounted by e2e/locale-sweep.spec.ts, e2e/visual.spec.ts, and e2e/responsive-audit.spec.ts",
};

/**
 * Argument overrides for client methods whose default placeholder fill either
 * destructures fields from an object parameter or omits optional query params
 * that staff hooks pass in production.
 */
const ARGUMENT_OVERRIDES: Readonly<Record<string, readonly unknown[]>> = {
  "availability.getTimeSlots": [{ venueId: PLACEHOLDER, date: "2026-01-01", partySize: 2 }],
  "availability.getDates": [
    { venueId: PLACEHOLDER, startDate: "2026-01-01", endDate: "2026-01-02", partySize: 2 },
  ],
  "floorPlans.list": [{ venueId: PLACEHOLDER, limit: 50 }],
  "guests.list": [{ venueId: PLACEHOLDER, limit: 50 }],
  "reservations.list": [{ venueId: PLACEHOLDER, limit: 50 }],
  "tables.list": [{ venueId: PLACEHOLDER, limit: 50 }],
  "venues.list": [{ limit: 50 }],
};

interface MockAnswer {
  status?: number;
  body?: string;
}

interface StandinPage {
  readonly page: Page;
  readonly answer: (url: string) => Promise<MockAnswer | null>;
}

function createStandinPage(): StandinPage {
  const registered: Array<{
    pattern: string | RegExp;
    handler: (route: unknown) => unknown;
  }> = [];

  const page = {
    route: async (pattern: string | RegExp, handler: (route: unknown) => unknown) => {
      registered.push({ pattern, handler });
    },
    addInitScript: async () => {},
    evaluate: async () => {},
  } as unknown as Page;

  return {
    page,
    answer: async (url) => {
      for (let i = registered.length - 1; i >= 0; i -= 1) {
        const entry = registered[i];
        if (!entry) continue;
        const { pattern, handler } = entry;
        const hit =
          typeof pattern === "string"
            ? new RegExp(
                `^${pattern
                  .replace(/[.+^${}()|[\]\\?]/g, "\\$&")
                  .replace(/\*\*/g, "@@")
                  .replace(/\*/g, "[^/]*")
                  .replace(/@@/g, ".*")}$`
              ).test(url)
            : pattern.test(url);
        if (!hit) continue;

        let fulfilled: MockAnswer | null = null;
        await handler({
          request: () => ({ method: () => "GET", url: () => url, postDataJSON: () => null }),
          fulfill: async (response: MockAnswer) => {
            fulfilled = response;
          },
          fallback: async () => {},
        });
        if (fulfilled) return fulfilled;
      }
      return null;
    },
  };
}

function walkSourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const fullPath = join(dir, name);
    if (statSync(fullPath).isDirectory()) return walkSourceFiles(fullPath);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [fullPath] : [];
  });
}

interface DiscoveredStaffGet {
  readonly methodKey: string;
  readonly url: string;
  readonly files: readonly string[];
}

function collectHospitalityApiUsages(): {
  apiCalls: Map<string, string[]>;
  endpointCalls: Map<string, string[]>;
} {
  const apiCalls = new Map<string, string[]>();
  const endpointCalls = new Map<string, string[]>();

  const add = (map: Map<string, string[]>, key: string, relFile: string): void => {
    const list = map.get(key);
    if (!list) map.set(key, [relFile]);
    else if (!list.includes(relFile)) list.push(relFile);
  };

  for (const file of walkSourceFiles(HOSPITALITY_SRC_DIR)) {
    const relFile = file.slice(HOSPITALITY_SRC_DIR.length + 1);
    const source = readFileSync(file, "utf8");

    for (const match of source.matchAll(/\bapi\.([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)\s*\(/g)) {
      const subClient = match[1];
      const method = match[2];
      if (!subClient || !method || subClient === "client") continue;
      add(apiCalls, `${subClient}.${method}`, relFile);
    }

    for (const match of source.matchAll(
      /\bendpointQueryOptions\s*\([^,]+,\s*([a-zA-Z0-9_]+Endpoints)\.([a-zA-Z0-9_]+)/g
    )) {
      const group = match[1];
      const key = match[2];
      if (!group || !key) continue;
      add(endpointCalls, `${group}.${key}`, relFile);
    }
  }

  return { apiCalls, endpointCalls };
}

function isEndpointDefinition(value: unknown): value is mbeTypes.AnyEndpointDefinition {
  return (
    value !== null &&
    typeof value === "object" &&
    "method" in value &&
    "path" in value &&
    typeof (value as { method: unknown }).method === "string" &&
    typeof (value as { path: unknown }).path === "string"
  );
}

async function discoverStaffGetEndpoints(): Promise<DiscoveredStaffGet[]> {
  const { apiCalls, endpointCalls } = collectHospitalityApiUsages();
  const discovered: DiscoveredStaffGet[] = [];
  const seenKeys = new Set<string>();

  const api = createApiClient({ baseUrl: BASE_URL }) as Record<string, unknown>;
  const realFetch = globalThis.fetch;
  let currentKey = "";
  let currentFiles: readonly string[] = [];

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const httpMethod = (init?.method ?? "GET").toUpperCase();
    if (httpMethod === "GET" && new URL(url).pathname.startsWith("/api/")) {
      if (!seenKeys.has(currentKey)) {
        seenKeys.add(currentKey);
        discovered.push({ methodKey: currentKey, url, files: currentFiles });
      }
    }
    return new Response(null, { status: 204 });
  }) as typeof globalThis.fetch;

  try {
    for (const methodKey of [...apiCalls.keys()].sort()) {
      const [subClient, method] = methodKey.split(".");
      if (!subClient || !method) continue;
      const instance = api[subClient] as
        Record<string, (...args: unknown[]) => unknown> | undefined;
      const fn = instance?.[method];
      if (typeof fn !== "function") continue;
      const args =
        ARGUMENT_OVERRIDES[methodKey] ?? Array.from({ length: fn.length }, () => PLACEHOLDER);
      currentKey = methodKey;
      currentFiles = apiCalls.get(methodKey) ?? [];
      // Expected: the 204 recorder returns no JSON body after recording the request.
      await Promise.resolve()
        .then(() => fn.apply(instance, [...args]))
        .then(
          () => undefined,
          () => undefined
        );
    }
  } finally {
    globalThis.fetch = realFetch;
  }

  const exportsRecord = mbeTypes as Record<string, unknown>;
  for (const endpointKey of [...endpointCalls.keys()].sort()) {
    const [group, key] = endpointKey.split(".");
    if (!group || !key) continue;
    const groupObj = exportsRecord[group] as Record<string, unknown> | undefined;
    const def = groupObj?.[key];
    if (!isEndpointDefinition(def)) continue;
    if (def.method.toUpperCase() !== "GET" || !def.path.startsWith("/api/")) continue;

    const mappedKey = group === "briefingEndpoints" ? `briefing.${key}` : endpointKey;
    if (seenKeys.has(mappedKey)) continue;
    seenKeys.add(mappedKey);

    const resolvedPath = def.path.replace(/:[^/]+/g, PLACEHOLDER);
    const querySuffix = def.query ? `?venueId=${PLACEHOLDER}` : "";
    discovered.push({
      methodKey: mappedKey,
      url: `${BASE_URL}${resolvedPath}${querySuffix}`,
      files: endpointCalls.get(endpointKey) ?? [],
    });
  }

  return discovered.sort((a, b) => a.methodKey.localeCompare(b.methodKey));
}

function isCovered(response: MockAnswer | null): boolean {
  return response !== null && (response.status ?? 200) < 500;
}

describe("mockApi staff GET coverage (#13178)", () => {
  it("discovers the hospitality staff GET surface without going vacuous", async () => {
    const staffGets = await discoverStaffGetEndpoints();
    expect(staffGets.length).toBeGreaterThanOrEqual(35);
  });

  it("answers every staff GET endpoint used by apps/hospitality/src/ unless allowlisted", async () => {
    const staffGets = await discoverStaffGetEndpoints();
    const mocked = createStandinPage();
    await mockApi(mocked.page);

    const unmocked: string[] = [];
    for (const req of staffGets) {
      if (req.methodKey in SPEC_OWNED_STAFF_GET_ENDPOINTS) continue;
      const response = await mocked.answer(req.url);
      if (!isCovered(response)) {
        unmocked.push(
          `${req.methodKey} (${req.url}) -> ${response ? `status ${response.status}` : "unmocked"} [used by: ${req.files.join(", ")}]`
        );
      }
    }

    expect(
      unmocked,
      "Add default route handlers in apps/hospitality/e2e/api-mocks.ts for every unmocked staff GET endpoint:\n" +
        unmocked.join("\n")
    ).toEqual([]);
  });

  it("ratchets SPEC_OWNED_STAFF_GET_ENDPOINTS so stale entries are removed", async () => {
    const staffGets = await discoverStaffGetEndpoints();
    const byKey = new Map(staffGets.map((req) => [req.methodKey, req]));
    const mocked = createStandinPage();
    await mockApi(mocked.page);

    const stale: string[] = [];
    for (const methodKey of Object.keys(SPEC_OWNED_STAFF_GET_ENDPOINTS)) {
      const req = byKey.get(methodKey);
      if (!req) {
        stale.push(
          `${methodKey} is no longer called by apps/hospitality/src/ — remove it from SPEC_OWNED_STAFF_GET_ENDPOINTS`
        );
        continue;
      }
      if (isCovered(await mocked.answer(req.url))) {
        stale.push(
          `${methodKey} now has a default mock in api-mocks.ts — remove it from SPEC_OWNED_STAFF_GET_ENDPOINTS`
        );
      }
    }

    expect(stale).toEqual([]);
  });

  it("serves schema-valid default payloads for time-upgrades and reservation events", async () => {
    const mocked = createStandinPage();
    await mockApi(mocked.page);

    const settingsRes = await mocked.answer(
      `${BASE_URL}/api/v1/venues/${PLACEHOLDER}/time-upgrades/settings`
    );
    expect(settingsRes?.status ?? 200).toBe(200);
    expect(() =>
      VenueTimeUpgradeSettingsSchema.parse(JSON.parse(settingsRes?.body ?? "null").data)
    ).not.toThrow();

    const changesRes = await mocked.answer(
      `${BASE_URL}/api/v1/venues/${PLACEHOLDER}/time-upgrades/changes?date=2026-05-17`
    );
    expect(changesRes?.status ?? 200).toBe(200);
    expect(() =>
      z.array(TimeUpgradeChangeSummarySchema).parse(JSON.parse(changesRes?.body ?? "null").data)
    ).not.toThrow();

    const reportRes = await mocked.answer(
      `${BASE_URL}/api/v1/venues/${PLACEHOLDER}/time-upgrades/report?from=2026-05-11&to=2026-05-17`
    );
    expect(reportRes?.status ?? 200).toBe(200);
    expect(() =>
      TimeUpgradePilotReportSchema.parse(JSON.parse(reportRes?.body ?? "null").data)
    ).not.toThrow();

    const eventsRes = await mocked.answer(
      `${BASE_URL}/api/v1/reservations/${PLACEHOLDER}/events?limit=50`
    );
    expect(eventsRes?.status ?? 200).toBe(200);
    expect(() =>
      mbeTypes.reservationEventEndpoints.list.responses[200].body.parse(
        JSON.parse(eventsRes?.body ?? "null")
      )
    ).not.toThrow();
  });
});
