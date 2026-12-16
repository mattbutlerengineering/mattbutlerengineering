/**
 * Host Stand (#12385): two devices on `/hospitality/host`.
 *
 * Proof that the feature works the way a host feels it: one device seats a party, the other's
 * floor changes without a reload, and a coworker's ring appears.
 *
 * Two browser contexts (A and B) share one Node-side venue (`host-stand-mock.ts`). A page's
 * mocked event stream is a one-shot body that Node cannot write to after the connection opens
 * (see the header of `realtime-collaboration.spec.ts`), so the mock holds each page's stream open
 * in the page and Node pushes the frames the real server would broadcast. The device a test acts
 * on drives the real UI against mocked endpoints; the other device only receives frames. The real
 * two-stream wire behaviour is covered server-side by #12379's integration test.
 *
 * The fixture plan has no "T12": its tables are "1" to "4" and "B1" (tbl_e2e_001..005). Table "3"
 * seats 2, "1" seats 4, "4" seats 8; "2" is occupied and "B1" needs bussing.
 */
import { AxeBuilder } from "@axe-core/playwright";
import { test as base, expect } from "@playwright/test";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { WCAG_A_AA_TAGS } from "./axe-tags.js";
import {
  createHostStandServer,
  party,
  type Coworker,
  type HostDevice,
  type HostStandServer,
  type Party,
} from "./host-stand-mock.js";

/** The dashboard's own storage key (LOCALE_STORAGE_KEY in src/i18n/runtime.tsx). */
const STAFF_STORAGE_KEY = "mbe-hospitality-locale";
const IPAD_LANDSCAPE = { width: 1180, height: 820 } as const;
const IPAD_PORTRAIT = { width: 820, height: 1180 } as const;
const PHONE = { width: 375, height: 812 } as const;
/** Headroom for a live frame to reach the page; waits are on the visible outcome, never a sleep. */
const LIVE_MS = 5_000;
/** SseClient backs off before it reconnects. */
const RECONNECT_MS = 30_000;

const ADA = party("wl_ada", "Ada Park", 2, 1);
const BEN = party("wl_ben", "Ben Ortiz", 4, 2);
const TABLE_3 = "tbl_e2e_003";

const MAYA: Coworker = {
  userId: "usr_maya",
  name: "Maya",
  colorIndex: 1,
  focus: { kind: "table", id: TABLE_3 },
  action: "seating",
};

type Catalog = Record<string, string>;

function flatten(node: unknown, prefix = ""): Catalog {
  if (typeof node === "string") return { [prefix]: node };
  if (node === null || typeof node !== "object") return {};
  return Object.entries(node).reduce<Catalog>(
    (all, [key, value]) => ({ ...all, ...flatten(value, prefix ? `${prefix}.${key}` : key) }),
    {}
  );
}

const loadCatalog = (tag: string): Catalog =>
  flatten(
    JSON.parse(readFileSync(new URL(`../src/i18n/catalogs/${tag}.json`, import.meta.url), "utf8"))
  );

/** The staff-facing sentence for a catalog key in `tag`, with `{{name}}` style values filled in. */
function copy(tag: string, key: string, values: Record<string, string | number> = {}): string {
  const value = { ...loadCatalog("en-US"), ...loadCatalog(tag) }[key];
  if (value === undefined) throw new Error(`No catalog value for ${key} in ${tag}`);
  return value.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name] ?? ""));
}

interface Devices {
  readonly server: HostStandServer;
  readonly a: HostDevice;
  readonly b: HostDevice;
}

interface Fixtures {
  /** One venue, two signed-in devices in `tag`'s locale, both on the Host Stand. */
  devices: (options?: {
    tag?: string;
    parties?: readonly Party[];
    viewport?: { width: number; height: number };
    reducedMotion?: "reduce" | "no-preference";
  }) => Promise<Devices>;
}

const test = base.extend<Fixtures>({
  devices: async ({ browser }, use) => {
    const opened: Array<{ context: BrowserContext; page: Page }> = [];
    await use(async ({ tag = "en-US", parties = [ADA, BEN], viewport, reducedMotion } = {}) => {
      const server = createHostStandServer({ parties });
      const open = async (): Promise<HostDevice> => {
        const device = await openDevice(browser, server, tag, viewport, reducedMotion);
        opened.push(device.handle);
        return device.device;
      };
      const a = await open();
      const b = await open();
      return { server, a, b };
    });
    for (const { context, page } of opened) {
      // Drain in-flight route handlers before teardown (see fixtures.ts / run 29116315283).
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await context.close();
    }
  },
});

async function openDevice(
  browser: Browser,
  server: HostStandServer,
  tag: string,
  viewport: { width: number; height: number } | undefined,
  reducedMotion: "reduce" | "no-preference" | undefined
): Promise<{ device: HostDevice; handle: { context: BrowserContext; page: Page } }> {
  const context = await browser.newContext({
    storageState: "e2e/.auth/user.json",
    baseURL: "http://localhost:3002/hospitality/",
    viewport: viewport ?? IPAD_LANDSCAPE,
    reducedMotion,
  });
  const page = await context.newPage();
  await page.addInitScript(([key, value]) => localStorage.setItem(key as string, value as string), [
    STAFF_STORAGE_KEY,
    tag,
  ] as const);
  await recordSpokenSentences(page);
  const device = await server.attach(page);
  await device.open();
  await expect(page.getByTestId("floor-plan-canvas-wrapper")).toBeVisible();
  // The first snapshot has landed once the table buttons carry a status.
  await expect(tableButton(page, "3", tag)).toHaveAccessibleName(/, \S/);
  // The loader speaks first ("Setting the table"); what a test hears starts at the page.
  await page.evaluate(() => ((window as unknown as SpokenWindow).__spoken.length = 0));
  return { device, handle: { context, page } };
}

interface SpokenWindow {
  __spoken: string[];
}

/** Every distinct sentence the page's polite live region held, in order. */
async function recordSpokenSentences(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const spoken: string[] = [];
    (window as unknown as SpokenWindow).__spoken = spoken;
    new MutationObserver(() => {
      const text = document
        .querySelector('[role="status"][aria-live="polite"]')
        ?.textContent?.trim();
      if (text && spoken[spoken.length - 1] !== text) spoken.push(text);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
}

const spoken = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as SpokenWindow).__spoken);

/** The overlay button for a table; its name is "Table 3, Seated" once the feed has a status. */
const tableButton = (page: Page, label: string, tag = "en-US") =>
  page.getByRole("button", {
    name: new RegExp(
      `^${copy(tag, "floorPlan.canvas.tableAria", { label }).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(,|$)`
    ),
  });

const waitlistRow = (page: Page, entry: Party) => page.getByTestId(`waitlist-row-${entry.id}`);

/** Presses on a waiting row, drags past the threshold and releases over a table. */
async function dragPartyToTable(
  page: Page,
  entry: Party,
  label: string,
  tag = "en-US"
): Promise<void> {
  const from = await waitlistRow(page, entry).boundingBox();
  const to = await tableButton(page, label, tag).boundingBox();
  if (!from || !to) throw new Error("the row or the table has no box to drag between");
  await page.mouse.move(from.x + 16, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 48, from.y + from.height / 2, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
}

const seatDialog = (page: Page, tag: string, entry: Party, label: string) =>
  page.getByRole("dialog", {
    name: copy(tag, "hostStand.seat.title", {
      name: entry.guestName,
      size: entry.partySize,
      table: label,
    }),
  });

/** The live region and the toast speak the same sentence, so the first match is enough. */
const saidAloud = (page: Page, sentence: string) =>
  page.getByRole("status").filter({ hasText: sentence }).first();

const ringedTables = (page: Page): Promise<string[]> =>
  page
    .getByTestId("presence-overlay")
    .evaluate((overlay) =>
      Array.from(overlay.querySelectorAll("[data-presence-ring]")).map(
        (ring) => ring.getAttribute("data-presence-ring") ?? ""
      )
    );

/** Both devices hear the same `presence:changed` snapshot, as the server broadcasts it. */
async function broadcastPresence({ a, b }: Devices, users: readonly Coworker[]): Promise<void> {
  await Promise.all([a.presence(users), b.presence(users)]);
}

async function expectRingOn(
  page: Page,
  tableId: string,
  name: string,
  tag = "en-US"
): Promise<void> {
  const chip = page.getByTestId("presence-overlay").getByRole("img", { name });
  await expect(chip).toBeVisible({ timeout: LIVE_MS });
  await expect.poll(() => ringedTables(page)).toEqual([tableId]);
  // The chip hangs under its own table, not under another one.
  const table = await tableButton(page, "3", tag).boundingBox();
  const at = await chip.boundingBox();
  if (!table || !at) throw new Error("the table or the chip has no box");
  expect(at.x + at.width / 2).toBeGreaterThan(table.x);
  expect(at.x + at.width / 2).toBeLessThan(table.x + table.width);
}

async function expectNoRing(page: Page): Promise<void> {
  await expect(page.getByTestId("presence-overlay").getByRole("img")).toHaveCount(0);
  await expect.poll(() => ringedTables(page)).toEqual([]);
}

test.describe("Host Stand: two devices on one venue", () => {
  test("1. presence: a coworker's ring and chip show on their table, and an empty snapshot clears them", async ({
    devices,
  }) => {
    const both = await devices();
    await broadcastPresence(both, [MAYA]);
    await expectRingOn(both.a.page, TABLE_3, "Maya");
    await expect.poll(() => spoken(both.a.page)).toContain("Maya is seating 3");
    await expectRingOn(both.b.page, TABLE_3, "Maya");

    await broadcastPresence(both, []);
    await expectNoRing(both.a.page);
    await expectNoRing(both.b.page);
  });

  test("1b. presence: a snapshot for another venue draws no ring", async ({ devices }) => {
    test.fail(
      true,
      "#12451: useSSESync stamps the active venue on every frame, so the guard is dead"
    );
    const { a } = await devices();
    const noor = (focus: string, action: Coworker["action"]): Coworker => ({
      userId: "usr_noor",
      name: "Noor",
      colorIndex: 2,
      focus: { kind: "table", id: focus },
      action,
    });
    // Positive control: a coworker on THIS venue is heard and ringed, so the stream is live.
    await a.presence([noor("tbl_e2e_001", "seating")]);
    await expect.poll(() => spoken(a.page)).toEqual(["Noor is seating 1"]);

    // The frame under test: a seating coworker on someone else's venue.
    await a.presence([MAYA], "ven_someone_elses");

    // A later frame for this venue proves the stream delivered the one before it, in order.
    await a.presence([noor("tbl_e2e_004", "viewing")]);
    await expect(
      a.page.getByTestId("presence-overlay").getByRole("img", { name: "Noor" })
    ).toBeVisible();
    await expect.poll(() => ringedTables(a.page)).toEqual(["tbl_e2e_004"]);

    // The spoken log is cumulative: had the other venue's frame been drawn, Maya was announced.
    expect(await spoken(a.page)).toEqual(["Noor is seating 1"]);
  });

  test("2. drag-to-seat: A seats a party, and B's floor and list follow without a reload", async ({
    devices,
  }) => {
    const { server, a, b } = await devices();
    await expect(waitlistRow(b.page, ADA)).toBeVisible();

    await dragPartyToTable(a.page, ADA, "3");
    const dialog = seatDialog(a.page, "en-US", ADA, "3");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: copy("en-US", "hostStand.seat.confirm") }).click();

    await expect(tableButton(a.page, "3")).toHaveAccessibleName("Table 3, Seated");
    await expect(waitlistRow(a.page, ADA)).toHaveCount(0);
    expect(server.walkIns()).toHaveLength(1);
    expect(server.walkIns()[0]).toMatchObject({ waitlistEntryId: ADA.id, tableId: TABLE_3 });

    // B was never touched: the broadcast frames alone move its floor.
    await expect(tableButton(b.page, "3")).toHaveAccessibleName("Table 3, Seated", {
      timeout: LIVE_MS,
    });
    await expect(waitlistRow(b.page, BEN)).toBeVisible();
  });

  test("2c. drag-to-seat: B's waitlist drops the party A seated, without a reload", async ({
    devices,
  }) => {
    test.fail(true, "#12449: no SSE event refreshes the waitlist on a second device");
    const { a, b } = await devices();
    await dragPartyToTable(a.page, ADA, "3");
    await seatDialog(a.page, "en-US", ADA, "3")
      .getByRole("button", { name: copy("en-US", "hostStand.seat.confirm") })
      .click();
    await expect(tableButton(b.page, "3")).toHaveAccessibleName("Table 3, Seated", {
      timeout: LIVE_MS,
    });
    await expect(waitlistRow(b.page, ADA)).toHaveCount(0, { timeout: LIVE_MS });
  });

  test("2b. replays: the same event twice and the same drop confirmed twice change nothing twice", async ({
    devices,
  }) => {
    const { server, a, b } = await devices();
    const event = [{ tableId: TABLE_3, status: "seated" }];
    await b.push("table-status:changed", event);
    await b.push("table-status:changed", event);
    // A later event on another table: the stream is ordered, so both replays are in by now.
    await b.push("table-status:changed", [{ tableId: "tbl_e2e_004", status: "seated" }]);
    await expect(tableButton(b.page, "4")).toHaveAccessibleName("Table 4, Seated", {
      timeout: LIVE_MS,
    });
    await expect(tableButton(b.page, "3")).toHaveAccessibleName("Table 3, Seated");
    await expect(b.page.getByRole("button", { name: /^Table 3, Seated$/ })).toHaveCount(1);
    // A status delta raises nothing to read or toast, however many times it arrives.
    await expect(b.page.getByRole("region", { name: /notifications/i })).toHaveText("");
    expect(await spoken(b.page)).toEqual([]);

    // The same confirm tapped twice while the first write is still in flight sends one write.
    const release = server.hold("walk-in");
    await dragPartyToTable(a.page, BEN, "1");
    const dialog = seatDialog(a.page, "en-US", BEN, "1");
    const confirm = dialog.getByRole("button", {
      name: new RegExp(
        `^(${copy("en-US", "hostStand.seat.confirm")}|${copy("en-US", "hostStand.seat.seating")})$`
      ),
    });
    await confirm.click({ noWaitAfter: true });
    await expect.poll(() => server.walkIns().length).toBe(1);
    // Forced: the button is already disabled and reads "Seating…", and the tap must still do nothing.
    await confirm.click({ force: true, noWaitAfter: true });
    await expect(dialog).toBeVisible();
    release();
    await expect(dialog).toBeHidden();
    expect(server.walkIns()).toHaveLength(1);
  });

  test("3. conflict: another device seated the party first, so A rolls back and says so", async ({
    devices,
  }) => {
    const { server, a } = await devices();
    // Another device seats Ada; no event has reached A yet, so A still lists her.
    server.setPartyStatus(ADA.id, "seated");

    await dragPartyToTable(a.page, ADA, "3");
    const dialog = seatDialog(a.page, "en-US", ADA, "3");
    await dialog.getByRole("button", { name: copy("en-US", "hostStand.seat.confirm") }).click();

    await expect(
      saidAloud(a.page, copy("en-US", "hostStand.seat.alreadySeated", { name: ADA.guestName }))
    ).toBeVisible();
    // Rolled back: the table is not left looking occupied, and the refetch drops the row.
    await expect(tableButton(a.page, "3")).toHaveAccessibleName("Table 3, Available");
    await expect(waitlistRow(a.page, ADA)).toHaveCount(0);
    expect(server.walkIns()).toHaveLength(1);
    expect(server.tableStatus(TABLE_3)).toBe("available");
  });

  test("3b. conflict: a table another device took says it was just taken, and nobody is seated", async ({
    devices,
  }) => {
    const { server, a } = await devices();
    server.setTableStatus(TABLE_3, "seated");

    await dragPartyToTable(a.page, ADA, "3");
    await seatDialog(a.page, "en-US", ADA, "3")
      .getByRole("button", { name: copy("en-US", "hostStand.seat.confirm") })
      .click();

    await expect(
      saidAloud(a.page, copy("en-US", "hostStand.seat.taken", { table: "3" }))
    ).toBeVisible();
    await expect(waitlistRow(a.page, ADA)).toBeVisible();
    expect(server.parties().find((entry) => entry.id === ADA.id)?.status).toBe("waiting");
  });

  test("3c. a party that was cancelled meanwhile rolls back, leaves the list, and fills no second table", async ({
    devices,
  }) => {
    const { server, a } = await devices();
    server.setPartyStatus(ADA.id, "cancelled");

    await dragPartyToTable(a.page, ADA, "3");
    await seatDialog(a.page, "en-US", ADA, "3")
      .getByRole("button", { name: copy("en-US", "hostStand.seat.confirm") })
      .click();

    await expect(waitlistRow(a.page, ADA)).toHaveCount(0);
    await expect(
      saidAloud(a.page, copy("en-US", "hostStand.seat.alreadySeated", { name: ADA.guestName }))
    ).toBeVisible();
    await expect(a.page.getByRole("button", { name: /^Table \S+, Seated$/ })).toHaveCount(1);
    await expect(tableButton(a.page, "2")).toHaveAccessibleName("Table 2, Seated");
  });

  test("4. keyboard: a party is picked up, moved with the arrows and seated without a pointer", async ({
    devices,
  }) => {
    const { server, a } = await devices();
    const { page } = a;
    const row = waitlistRow(page, ADA);
    await row.focus();
    await row.press("Space");
    await expect(tableButton(page, "3")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(tableButton(page, "1")).toBeFocused();
    await page.keyboard.press("Enter");

    const dialog = seatDialog(page, "en-US", ADA, "1");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: copy("en-US", "hostStand.seat.confirm") }).click();
    await expect(dialog).toBeHidden();

    await expect
      .poll(() => spoken(page))
      .toEqual([
        copy("en-US", "hostStand.pickUp.pickedUp", { name: ADA.guestName, size: 2 }),
        copy("en-US", "hostStand.pickUp.candidate", { table: "1", capacity: 4 }),
        copy("en-US", "waitlist.announce.seated", { name: ADA.guestName, table: "1" }),
      ]);
    expect(server.walkIns()).toHaveLength(1);
    expect(server.walkIns()[0]).toMatchObject({ waitlistEntryId: ADA.id, tableId: "tbl_e2e_001" });
  });

  test("4b. keyboard: Escape puts the party down and seats nobody", async ({ devices }) => {
    const { server, a } = await devices();
    const row = waitlistRow(a.page, ADA);
    await row.focus();
    await row.press("Space");
    await a.page.keyboard.press("Escape");
    await expect(row).toBeFocused();
    await expect
      .poll(() => spoken(a.page))
      .toEqual([
        copy("en-US", "hostStand.pickUp.pickedUp", { name: ADA.guestName, size: 2 }),
        copy("en-US", "hostStand.pickUp.cancelled", { name: ADA.guestName }),
      ]);
    expect(server.walkIns()).toHaveLength(0);
  });

  test("5. text first: one text goes out and the row reads Texted; Seat now alone never texts", async ({
    devices,
  }) => {
    const { server, a } = await devices();
    const { page } = a;

    await dragPartyToTable(page, BEN, "1");
    await seatDialog(page, "en-US", BEN, "1")
      .getByRole("button", { name: copy("en-US", "hostStand.seat.confirm") })
      .click();
    await expect(waitlistRow(page, BEN)).toHaveCount(0);
    expect(server.notifies()).toEqual([]);

    await dragPartyToTable(page, ADA, "3");
    const dialog = seatDialog(page, "en-US", ADA, "3");
    await dialog.getByRole("button", { name: copy("en-US", "hostStand.text.action") }).click();
    await expect(
      dialog.getByText(copy("en-US", "hostStand.text.confirm", { name: "Ada Park" }))
    ).toBeVisible();
    const release = server.hold("notify");
    const send = dialog.getByRole("button", {
      name: new RegExp(
        `^(${copy("en-US", "hostStand.text.send")}|${copy("en-US", "hostStand.text.sending")})$`
      ),
    });
    await send.click({ noWaitAfter: true });
    await expect.poll(() => server.notifies().length).toBe(1);
    // Forced: the button is already disabled and reads "Texting…", and the tap must still do nothing.
    await send.click({ force: true, noWaitAfter: true });
    await expect(dialog).toBeVisible();
    release();

    await expect(dialog).toBeHidden();
    await expect(waitlistRow(page, ADA)).toContainText(copy("en-US", "hostStand.text.texted"));
    expect(server.notifies()).toEqual([ADA.id]);
    expect(server.walkIns()).toHaveLength(1);
  });

  test("8. empty: no waitlist and no arrivals say so, and nothing can be dragged", async ({
    devices,
  }) => {
    const { a } = await devices({ parties: [] });
    await expect(a.page.getByText(copy("en-US", "hostStand.panel.waitlistEmpty"))).toBeVisible();
    await expect(a.page.getByText(copy("en-US", "hostStand.panel.arrivalsEmpty"))).toBeVisible();
    await expect(a.page.getByTestId("host-stand-waitlist").getByRole("group")).toHaveCount(0);
  });

  test("8b. empty: a plan with no tables offers the way to add one", async ({ devices }) => {
    const { a } = await devices();
    await a.page.route("**/api/v1/tables?*", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: [], pagination: { page: 1, pageSize: 100, total: 0 } }),
      })
    );
    await a.page.reload();
    await expect(
      a.page.getByRole("heading", { name: copy("en-US", "hostStand.noPlan.heading") })
    ).toBeVisible();
    await expect(
      a.page.getByRole("link", { name: copy("en-US", "hostStand.noPlan.action") })
    ).toBeVisible();
  });

  test("9. the connection drops: the plan and the page say so, rings clear, and all of it lifts on return", async ({
    devices,
  }) => {
    // The client backs off before it reconnects (1s, doubling, capped at 30s): outlast it.
    test.setTimeout(RECONNECT_MS * 3);
    const both = await devices();
    const { page } = both.b;
    await both.b.presence([MAYA]);
    await expectRingOn(page, TABLE_3, "Maya");

    await both.b.dropStream();
    await expect(page.getByTestId("floor-plan-stale-indicator")).toBeVisible({ timeout: LIVE_MS });
    await expect(page.getByTestId("offline-banner")).toBeVisible();
    await expectNoRing(page);

    await both.b.restoreStream();
    await expect(page.getByTestId("floor-plan-stale-indicator")).toBeHidden({
      timeout: RECONNECT_MS,
    });
    await expect(page.getByTestId("offline-banner")).toBeHidden();
  });
});

/** `rule: help -> selectors`, one line per violation, so a failure names the node to fix. */
type AxeResults = Awaited<ReturnType<AxeBuilder["analyze"]>>;

const violationsOf = (results: AxeResults): string[] =>
  results.violations.map(
    (violation) =>
      `${violation.id}: ${violation.help} -> ${violation.nodes.map((node) => node.target.join(" ")).join(" | ")}`
  );

/** Rules with a filed product bug; the test below them fails until it is fixed (#12450). */
const KNOWN_AXE_RULES = ["list"];

test.describe("Host Stand: layout, accessibility and motion", () => {
  const SIZES = [
    ["iPad landscape", IPAD_LANDSCAPE],
    ["iPad portrait", IPAD_PORTRAIT],
    ["phone", PHONE],
  ] as const;

  for (const [name, viewport] of SIZES) {
    test(`6. ${name} ${viewport.width}x${viewport.height}: no sideways scroll and no axe violations`, async ({
      devices,
    }) => {
      const both = await devices({ viewport });
      await broadcastPresence(both, [MAYA]);
      await expectRingOn(both.a.page, TABLE_3, "Maya");

      const overflow = await both.a.page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow).toBeLessThanOrEqual(0);

      const results = await new AxeBuilder({ page: both.a.page })
        .withTags(WCAG_A_AA_TAGS)
        .disableRules(KNOWN_AXE_RULES)
        .analyze();
      expect(violationsOf(results)).toEqual([]);
    });
  }

  test("6a. the waitlist is a valid list for assistive technology", async ({ devices }) => {
    test.fail(true, "#12450: the waitlist <ul> holds <li role=group>");
    const { a } = await devices();
    const results = await new AxeBuilder({ page: a.page })
      .withTags(WCAG_A_AA_TAGS)
      .withRules(KNOWN_AXE_RULES)
      .analyze();
    expect(violationsOf(results)).toEqual([]);
  });

  test("6b. phone: Seat at… seats a party by touch", async ({ devices }) => {
    const { server, a } = await devices({ viewport: PHONE });
    const choose = a.page.getByRole("combobox", {
      name: copy("en-US", "hostStand.seatAt.label", { name: ADA.guestName }),
    });
    await choose.click();
    await a.page
      .getByRole("option", {
        name: copy("en-US", "hostStand.seatAt.option", { name: "3", capacity: 2 }),
      })
      .click();
    await seatDialog(a.page, "en-US", ADA, "3")
      .getByRole("button", { name: copy("en-US", "hostStand.seat.confirm") })
      .click();
    await expect(tableButton(a.page, "3")).toHaveAccessibleName("Table 3, Seated");
    expect(server.walkIns()).toHaveLength(1);
  });

  test("6c. reduced motion: no ring pulse and no ghost easing", async ({ devices }) => {
    const both = await devices({ reducedMotion: "reduce" });
    await broadcastPresence(both, [MAYA]);
    await expectRingOn(both.a.page, TABLE_3, "Maya");

    const overlayAnimations = await both.a.page
      .getByTestId("presence-overlay")
      .evaluate((overlay) =>
        [overlay, ...Array.from(overlay.querySelectorAll("*"))].map((node) => {
          const style = getComputedStyle(node);
          return `${style.animationName} ${style.transitionDuration}`;
        })
      );
    expect(overlayAnimations.every((value) => value.startsWith("none "))).toBe(true);

    const from = await waitlistRow(both.a.page, ADA).boundingBox();
    if (!from) throw new Error("the row has no box");
    await both.a.page.mouse.move(from.x + 16, from.y + from.height / 2);
    await both.a.page.mouse.down();
    await both.a.page.mouse.move(from.x + 80, from.y + from.height / 2 + 40, { steps: 6 });
    const ghost = both.a.page.getByTestId("seat-drag-ghost");
    await expect(ghost).toBeVisible();
    const motion = await ghost.evaluate((node) => {
      const style = getComputedStyle(node);
      return { animation: style.animationName, transition: style.transitionDuration };
    });
    await both.a.page.mouse.up();
    expect(motion.animation).toBe("none");
    expect(motion.transition.split(",").every((duration) => parseFloat(duration) === 0)).toBe(true);
  });
});

test.describe("Host Stand: translated", () => {
  for (const tag of ["es-MX", "fr-CA"] as const) {
    test(`7. ${tag}: presence and seating speak the venue's language`, async ({ devices }) => {
      const both = await devices({ tag });
      await expect.poll(() => both.a.page.evaluate(() => document.documentElement.lang)).toBe(tag);

      await broadcastPresence(both, [MAYA]);
      await expectRingOn(both.a.page, TABLE_3, "Maya", tag);
      await expect
        .poll(() => spoken(both.a.page))
        .toContain(copy(tag, "presence.seating", { name: "Maya", table: "3" }));

      await dragPartyToTable(both.a.page, ADA, "3", tag);
      const dialog = seatDialog(both.a.page, tag, ADA, "3");
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: copy(tag, "hostStand.seat.confirm") }).click();
      await expect(dialog).toBeHidden();
      await expect(
        saidAloud(
          both.a.page,
          copy(tag, "waitlist.announce.seated", { name: ADA.guestName, table: "3" })
        )
      ).toBeVisible();
      await expect(tableButton(both.b.page, "3", tag)).toHaveAccessibleName(
        copy(tag, "floorPlan.canvas.tableAriaWithStatus", {
          label: "3",
          status: copy(tag, "floorPlan.statusLegend.seated"),
        }),
        { timeout: LIVE_MS }
      );
    });
  }
});
