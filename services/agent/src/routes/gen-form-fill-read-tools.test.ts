import { describe, it, expect, vi, afterEach } from "vitest";
// eslint-disable-next-line no-restricted-imports -- the GET-only check drives the real client
import { createApiClient } from "@mbe/api-client";
import { createFormFillTools, type FormFillContext } from "./gen-form-fill-tools.js";

type Exec = (input: unknown) => Promise<Record<string, unknown>>;

const GARCIAS = [
  {
    id: "g-ana",
    name: "Ana Garcia",
    visitCount: 12,
    email: "ana@example.com",
    phone: "+15550100",
  },
  {
    id: "g-luis",
    name: "Luis Garcia",
    visitCount: 3,
    email: "luis@example.com",
    phone: "+15550101",
  },
];

function slot(iso: string, available = true) {
  return { time: iso, available };
}

type AnyFn = (...args: never[]) => Promise<unknown>;

function fakeApi(overrides: { search?: AnyFn; slots?: AnyFn } = {}): FormFillContext["api"] {
  return {
    guests: {
      search: vi.fn(
        overrides.search ??
          (async (p: { query?: string }) => ({
            data: GARCIAS.filter((g) =>
              g.name.toLowerCase().includes((p.query ?? "").toLowerCase())
            ),
          }))
      ),
    },
    availability: {
      getTimeSlots: vi.fn(
        overrides.slots ??
          (async () => [
            slot("2026-12-04T03:00:00.000Z"),
            slot("2026-12-04T03:30:00.000Z"),
            slot("2026-12-04T04:00:00.000Z", false),
          ])
      ),
    },
  } as unknown as FormFillContext["api"];
}

function setup(api: FormFillContext["api"] = fakeApi(), extra: Partial<FormFillContext> = {}) {
  const ctx: FormFillContext = {
    api,
    venueId: "venue-1",
    timeZone: "America/Los_Angeles",
    draft: { partySize: "6", date: "2026-12-03" },
    date: "2026-12-03",
    log: { info: vi.fn(), error: vi.fn() } as unknown as FormFillContext["log"],
    ...extra,
  };
  const tools = createFormFillTools(ctx) as unknown as Record<string, { execute: Exec }>;
  return {
    api,
    search: (name: string) => tools.search_guests!.execute({ name }),
    slots: (date: string, partySize: number) => tools.list_open_slots!.execute({ date, partySize }),
    propose: (form: string, data: Record<string, string>) =>
      tools.propose_form_patch!.execute({ form, data }),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("search_guests", () => {
  it("returns id, name and visit count only, never email or phone", async () => {
    const out = await setup().search("Garcia");
    expect(out).toEqual({
      matches: [
        { id: "g-ana", name: "Ana Garcia", visitCount: 12 },
        { id: "g-luis", name: "Luis Garcia", visitCount: 3 },
      ],
    });
    expect(JSON.stringify(out)).not.toMatch(/example\.com|\+1555/);
  });

  it("returns at most 5 matches", async () => {
    const many = Array.from({ length: 9 }, (_, i) => ({
      id: `g${i}`,
      name: `Garcia ${i}`,
      visitCount: i,
    }));
    const out = await setup(fakeApi({ search: async () => ({ data: many }) })).search("Garcia");
    expect((out.matches as unknown[]).length).toBe(5);
  });

  it("answers a short could-not-look-that-up result when the API errors, without throwing", async () => {
    const api = fakeApi({
      search: async () => {
        throw new Error("boom");
      },
    });
    const out = await setup(api).search("Garcia");
    expect(String(out.error)).toMatch(/couldn't look that up/i);
  });
});

describe("list_open_slots", () => {
  it("lists the available times as venue-local HH:mm", async () => {
    const out = await setup().slots("2026-12-03", 6);
    expect(out).toEqual({ date: "2026-12-03", partySize: 6, times: ["19:00", "19:30"] });
  });

  it("answers a could-not-look-that-up result when the API errors", async () => {
    const api = fakeApi({
      slots: async () => {
        throw new Error("boom");
      },
    });
    const out = await setup(api).slots("2026-12-03", 6);
    expect(String(out.error)).toMatch(/couldn't look that up/i);
  });
});

describe("propose_form_patch refusals", () => {
  it("refuses a guestId that no search_guests call returned in this request", async () => {
    const t = setup();
    const out = await t.propose("newReservation", { guestId: "g-ana" });
    expect(out.ok).toBe(false);
    await t.search("Ana");
    expect((await t.propose("newReservation", { guestId: "g-ana" })).ok).toBe(true);
  });

  it("refuses any guest field after a search with two matches (two Garcias)", async () => {
    const t = setup();
    await t.search("Garcia");
    for (const field of ["guestId", "guestName", "guestEmail", "guestPhone"]) {
      const out = await t.propose("newReservation", { [field]: "g-ana" });
      expect(out.ok).toBe(false);
    }
    // Non-guest fields still pass.
    expect((await t.propose("newReservation", { partySize: "6" })).ok).toBe(true);
  });

  it("accepts the guest once a narrower search leaves one match", async () => {
    const t = setup();
    await t.search("Garcia");
    await t.search("Ana Garcia");
    expect((await t.propose("newReservation", { guestId: "g-ana" })).ok).toBe(true);
  });

  it("refuses a startTime that is not in the memoised slots for the patched date and party", async () => {
    const t = setup();
    // No slots call made at all.
    expect((await t.propose("newReservation", { startTime: "19:00" })).ok).toBe(false);
    await t.slots("2026-12-03", 6);
    expect((await t.propose("newReservation", { startTime: "03:00" })).ok).toBe(false);
    expect((await t.propose("newReservation", { startTime: "19:30" })).ok).toBe(true);
    // A different party size has no memo.
    expect((await t.propose("newReservation", { startTime: "19:30", partySize: "4" })).ok).toBe(
      false
    );
    // A different date has no memo.
    expect((await t.propose("newReservation", { startTime: "19:30", date: "2026-12-05" })).ok).toBe(
      false
    );
  });

  it("memoises the slots per request: one API call for repeated lookups", async () => {
    const t = setup();
    await t.slots("2026-12-03", 6);
    await t.slots("2026-12-03", 6);
    expect(
      (t.api as unknown as { availability: { getTimeSlots: ReturnType<typeof vi.fn> } })
        .availability.getTimeSlots
    ).toHaveBeenCalledTimes(1);
  });

  it("does not apply the slot rule to other forms", async () => {
    const t = setup();
    expect((await t.propose("editReservation", { endTime: "21:00" })).ok).toBe(true);
  });
});

describe("read-only requests", () => {
  it("makes only GET requests to the API", async () => {
    const methods: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init?: { method?: string }) => {
        methods.push(init?.method ?? "GET");
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      })
    );
    const api = createApiClient({ baseUrl: "http://localhost:3000", getAccessToken: () => "tok" });
    const t = setup(api as unknown as FormFillContext["api"]);
    await t.search("Garcia");
    await t.slots("2026-12-03", 6);
    await t.propose("newReservation", { partySize: "6" });
    expect(methods.length).toBeGreaterThan(0);
    expect(new Set(methods)).toEqual(new Set(["GET"]));
  });
});
