/**
 * Router-level tests for the /v/:slug and /book/:slug venue meta injection
 * (#12539): routing dispatch, fail-open behaviour and that the injected
 * JSON-LD <script> still gets the per-request CSP nonce.
 *
 * Uses a small HTMLRewriter stand-in (the real one is a Workers API) that
 * supports the selectors venue-meta.js and the nonce injector use.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

class MockHTMLRewriter {
  constructor() {
    this.handlers = [];
  }

  on(selector, handler) {
    this.handlers.push({ selector, handler });
    return this;
  }

  transform(response) {
    const handlers = this.handlers;
    const body = new ReadableStream({
      async start(controller) {
        let html = await response.text();
        for (const { selector, handler } of handlers) {
          if (selector === "script") {
            handler.element({
              setAttribute: (a, v) => (html = html.replace(/<script/g, `<script ${a}="${v}"`)),
            });
          } else if (selector === "title") {
            html = html.replace(/<title>[^<]*<\/title>/, () => {
              handler.element({ remove() {} });
              return "";
            });
          } else if (selector === 'meta[name="description"]') {
            html = html.replace(/<meta name="description"[^>]*>/, () => {
              handler.element({ remove() {} });
              return "";
            });
          } else if (selector === 'link[rel="canonical"]') {
            html = html.replace(/<link rel="canonical"[^>]*>/, () => {
              handler.element({ remove() {} });
              return "";
            });
          } else if (selector === "head") {
            handler.element({
              append: (content) => (html = html.replace("</head>", `${content}</head>`)),
            });
          }
        }
        controller.enqueue(new TextEncoder().encode(html));
        controller.close();
      },
    });
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  }
}
globalThis.HTMLRewriter = MockHTMLRewriter;

import edgeRouter from "./edge-router.js";

const SLUG = "casa-rosa";
const SPA_HTML =
  "<html><head><title>Hospitality — Matt Butler Engineering</title>" +
  '<meta name="description" content="Generic shell description.">' +
  '<link rel="canonical" href="https://mattbutlerengineering.com/hospitality"></head>' +
  '<body><script src="/a.js"></script></body></html>';

function createHospitalityBinding() {
  return {
    fetch: vi.fn(
      async () => new Response(SPA_HTML, { status: 200, headers: { "Content-Type": "text/html" } })
    ),
  };
}

function createEnv(binding = createHospitalityBinding()) {
  const other = () => ({ fetch: vi.fn(async () => new Response("<html></html>")) });
  return {
    API_ORIGIN: "https://api.mattbutlerengineering.com",
    MARKETING: other(),
    HOSPITALITY: binding,
    RIALTO: other(),
    GEN: other(),
    HEALTH_STATE: { get: vi.fn(async () => null) },
  };
}

function venuePayload(overrides = {}) {
  return {
    data: {
      name: "Casa Rosa",
      slug: SLUG,
      operatingHours: { monday: { open: "11:00", close: "22:00" } },
      profile: {
        cuisines: ["Mexican"],
        address: {
          line1: "123 Main St",
          city: "Los Angeles",
          region: "CA",
          postalCode: "90012",
          country: "US",
        },
        description: "Family-owned Mexican tapas in the Arts District.",
      },
      ...overrides,
    },
  };
}

const getReq = (host, path) => new Request(`https://${host}${path}`, { method: "GET" });

describe("/v/:slug and /book/:slug venue meta", () => {
  let fetchSpy;
  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, "fetch");
  });

  const mockVenue = (body, status = 200) =>
    fetchSpy.mockResolvedValue(
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      })
    );

  it("injects title, description, canonical and JSON-LD on /v/:slug", async () => {
    mockVenue(venuePayload());
    const res = await edgeRouter.fetch(getReq("eat-sheet.com", `/v/${SLUG}`), createEnv());
    const html = await res.text();
    expect(html).toContain("<title>Casa Rosa</title>");
    expect(html).not.toContain("Generic shell description");
    expect(html).toContain('<link rel="canonical" href="https://eat-sheet.com/v/casa-rosa">');
    expect(html).toContain('"@type":"Restaurant"');
    expect(fetchSpy.mock.calls[0][0]).toBe(
      `https://api.mattbutlerengineering.com/public/v1/venues/${SLUG}`
    );
  });

  it("also injects on /book/:slug", async () => {
    mockVenue(venuePayload());
    const res = await edgeRouter.fetch(getReq("eat-sheet.com", `/book/${SLUG}`), createEnv());
    const html = await res.text();
    expect(html).toContain("<title>Casa Rosa</title>");
  });

  it("applies the CSP nonce to the injected JSON-LD script tag", async () => {
    mockVenue(venuePayload());
    const res = await edgeRouter.fetch(getReq("eat-sheet.com", `/v/${SLUG}`), createEnv());
    const html = await res.text();
    const nonce = res.headers.get("Content-Security-Policy").match(/'nonce-([a-f0-9]+)'/)[1];
    expect(html).toContain(`<script nonce="${nonce}" type="application/ld+json">`);
  });

  it.each([
    ["unknown slug (404)", () => mockVenue({}, 404)],
    ["network error", () => fetchSpy.mockRejectedValue(new Error("boom"))],
  ])("serves the unmodified shell, never a 5xx, on %s", async (_label, arrange) => {
    arrange();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await edgeRouter.fetch(getReq("eat-sheet.com", `/v/${SLUG}`), createEnv());
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Hospitality — Matt Butler Engineering");
  });

  it("leaves other hospitality paths and non-hospitality hosts untouched", async () => {
    const env = createEnv();
    const other = await (await edgeRouter.fetch(getReq("eat-sheet.com", "/timeline"), env)).text();
    expect(other).toContain("Generic shell description");
    const marketing = await edgeRouter.fetch(
      getReq("mattbutlerengineering.com", `/v/${SLUG}`),
      env
    );
    expect(env.MARKETING.fetch).toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await marketing.text()).not.toContain("Restaurant");
  });
});
