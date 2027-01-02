import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isKnownHospitalityPath } from "./hospitality-routes.js";
import edgeRouter from "./edge-router.js";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const ORIGIN = "https://mattbutlerengineering.com";
const EAT_SHEET = "https://eat-sheet.com";

/**
 * Production pages from apps/hospitality/src/main.tsx. Nested availability
 * children are listed as full paths. The DEV-only identity sheet is omitted
 * from production builds, so it is not a known public path.
 */
const PRODUCTION_ROUTES = [
  "/",
  "/book/:venueSlug",
  "/book/:venueSlug/checkout",
  "/v/:venueSlug",
  "/menu/:venueSlug",
  "/menu/:venueSlug/:menuSlug",
  "/reservations/manage",
  "/slot-alerts/manage",
  "/i/:token",
  "/p/:token",
  "/feedback/:token",
  "/callback",
  "/onboarding",
  "/timeline",
  "/dashboard",
  "/group",
  "/activity",
  "/reservations",
  "/guests",
  "/host",
  "/waitlist",
  "/events",
  "/events/:id",
  "/briefing",
  "/night",
  "/floor-plans",
  "/floor-plans/:id",
  "/availability",
  "/availability/booking-rules",
  "/availability/history",
  "/availability/calendar",
  "/availability/schedules",
  "/availability/exceptions",
  "/availability/blocks",
  "/availability/hours",
  "/availability/seasonal",
  "/availability/seasonal/new",
  "/availability/seasonal/compare",
  "/availability/seasonal/:scheduleId",
  "/availability/floor-plans",
  "/availability/floor-plans/:id",
  "/availability/special-dates",
  "/availability/closures",
  "/availability/explain",
  "/availability/explain/walk",
  "/availability/map",
  "/help",
  "/help/availability",
  "/terminology",
  "/menus",
  "/menus/:menuId",
  "/booking-widget",
  "/chat",
  "/profile",
  "/settings",
  "/setup",
  "/setup/hours",
];

function samplePath(route) {
  return route.replace(/:[^/]+/g, "abc");
}

function declaredMainPaths() {
  const src = readFileSync(resolve(ROOT, "apps/hospitality/src/main.tsx"), "utf8");
  return [...src.matchAll(/path:\s*"([^"]+)"/g)]
    .map((match) => match[1])
    .filter((path) => path !== "*");
}

function coversDeclaredPath(route, declared) {
  return route === `/${declared}` || route.endsWith(`/${declared}`);
}

describe("isKnownHospitalityPath", () => {
  it("knows every production route declared in main.tsx", () => {
    const declared = declaredMainPaths();
    expect(declared).toContain("book/:venueSlug");
    expect(declared).toContain("reservations/manage");
    expect(declared).toContain("booking-rules");
    expect(declared).toContain("callback");
    expect(declared).not.toContain("dev/identity-sheet");
    for (const path of declared) {
      expect(
        PRODUCTION_ROUTES.some((route) => coversDeclaredPath(route, path)),
        path
      ).toBe(true);
    }
    for (const route of PRODUCTION_ROUTES) {
      const sample = samplePath(route);
      const apex = sample === "/" ? "/hospitality" : `/hospitality${sample}`;
      expect(isKnownHospitalityPath(apex), apex).toBe(true);
      expect(isKnownHospitalityPath(`${apex}/`), `${apex}/`).toBe(true);
      expect(isKnownHospitalityPath(sample), sample).toBe(true);
    }
  });

  it("matches static segments case-insensitively, like React Router", () => {
    expect(isKnownHospitalityPath("/hospitality")).toBe(true);
    expect(isKnownHospitalityPath("/HOSPITALITY/Timeline")).toBe(true);
    expect(isKnownHospitalityPath("/hospitality/Book/Casa-Rosa")).toBe(true);
    expect(isKnownHospitalityPath("/hospitality/Reservations/Manage")).toBe(true);
  });

  it("rejects unknown pages, including the reproduced live URLs", () => {
    for (const path of [
      "/hospitality/does-not-exist",
      "/hospitality/does-not-exist/",
      "/hospitality/manage",
      "/hospitality/manage/",
      "/hospitality/anything",
      "/hospitality/login",
      "/hospitality/availability/does-not-exist",
      "/hospitality/book",
      "/hospitality/book/a/b",
      "/hospitality/menu/a/b/c",
      "/does-not-exist",
      "/manage",
      "/dev/identity-sheet",
    ]) {
      expect(isKnownHospitalityPath(path), path).toBe(false);
    }
  });
});

class PassthroughHTMLRewriter {
  on() {
    return this;
  }
  transform(response) {
    return response;
  }
}

describe("edge router hospitality status", () => {
  vi.stubGlobal("HTMLRewriter", PassthroughHTMLRewriter);

  const html = (body) =>
    new Response(body, { status: 200, headers: { "Content-Type": "text/html" } });
  const envWith = (response) => ({
    API_ORIGIN: "https://api.mattbutlerengineering.com",
    HOSPITALITY: { fetch: vi.fn(async () => response) },
    MARKETING: { fetch: vi.fn(async () => html("<html>m</html>")) },
    RIALTO: { fetch: vi.fn(async () => html("<html>r</html>")) },
    GEN: { fetch: vi.fn(async () => html("<html>g</html>")) },
  });
  const get = async (url, env) => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 404 }));
    try {
      return await edgeRouter.fetch(new Request(url), env);
    } finally {
      fetchSpy.mockRestore();
    }
  };

  it("answers an unknown /hospitality page with 404 and the SPA HTML", async () => {
    for (const path of [
      "/hospitality/does-not-exist",
      "/hospitality/manage",
      "/hospitality/manage?token=invalid-test",
    ]) {
      const res = await get(`${ORIGIN}${path}`, envWith(html("<html>SPA</html>")));
      expect(res.status, path).toBe(404);
      expect(await res.text()).toContain("SPA");
    }
  });

  it("keeps 200 for every hospitality sitemap URL (#15759)", async () => {
    const xml = readFileSync(resolve(ROOT, "apps/marketing/public/sitemap.xml"), "utf8");
    const paths = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)]
      .map((m) => new URL(m[1]).pathname)
      .filter((p) => p === "/hospitality" || p.startsWith("/hospitality/"));
    expect(paths.length).toBeGreaterThan(0);
    for (const p of paths) {
      const res = await get(`${ORIGIN}${p}`, envWith(html("<html>SPA</html>")));
      expect(res.status, p).toBe(200);
    }
  });

  it("keeps 200 for valid /hospitality routes, including guest, staff, and auth paths", async () => {
    for (const path of [
      "/hospitality",
      "/hospitality/",
      "/hospitality/timeline",
      "/hospitality/book/casa-rosa",
      "/hospitality/menu/casa-rosa",
      "/hospitality/menu/casa-rosa/dinner",
      "/hospitality/reservations/manage",
      "/hospitality/reservations/manage?token=abc",
      "/hospitality/callback",
      "/hospitality/availability/floor-plans",
      "/hospitality/i/invite-token",
      "/hospitality/feedback/feedback-token",
      "/hospitality/v/casa-rosa",
    ]) {
      const res = await get(`${ORIGIN}${path}`, envWith(html("<html>SPA</html>")));
      expect(res.status, path).toBe(200);
    }
  });

  it("answers unknown eat-sheet.com pages with 404 and keeps valid host-root routes 200", async () => {
    const unknown = await get(`${EAT_SHEET}/does-not-exist`, envWith(html("<html>SPA</html>")));
    expect(unknown.status).toBe(404);
    expect(await unknown.text()).toContain("SPA");

    for (const path of [
      "/",
      "/timeline",
      "/book/casa-rosa",
      "/reservations/manage",
      "/feedback/feedback-token",
    ]) {
      const res = await get(`${EAT_SHEET}${path}`, envWith(html("<html>SPA</html>")));
      expect(res.status, path).toBe(200);
    }
  });

  it("does not turn non-HTML assets into 404", async () => {
    const asset = new Response("body{}", {
      status: 200,
      headers: { "Content-Type": "text/css" },
    });
    const res = await get(`${ORIGIN}/hospitality/assets/app.css`, envWith(asset));
    expect(res.status).toBe(200);
  });
});
