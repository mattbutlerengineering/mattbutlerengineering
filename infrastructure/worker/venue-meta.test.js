/**
 * Tests for the /v/:slug and /book/:slug crawler-visible meta (#12539):
 * title, description, canonical and Restaurant JSON-LD built from the
 * public venue payload.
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
          if (selector === "head > title") {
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
          } else if (/^meta\[property="og:(title|description|url)"\]$/.test(selector)) {
            const prop = selector.match(/og:\w+/)[0];
            html = html.replace(new RegExp(`<meta\\s+property="${prop}"[^>]*>`), () => {
              handler.element({ remove() {} });
              return "";
            });
          } else if (/^meta\[name="twitter:(title|description)"\]$/.test(selector)) {
            const name = selector.match(/twitter:\w+/)[0];
            html = html.replace(new RegExp(`<meta\\s+name="${name}"[^>]*>`), () => {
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

import { venueSlugFrom, buildVenueMeta, buildVenueJsonLd, injectVenueMeta } from "./venue-meta.js";

const SHELL_HTML =
  "<html><head><title>Hospitality — Matt Butler Engineering</title>" +
  '<meta name="description" content="Generic shell description.">' +
  '<meta property="og:title" content="Generic og title" />' +
  '<meta property="og:description" content="Generic og description" />' +
  '<meta property="og:url" content="https://mattbutlerengineering.com/hospitality" />' +
  '<meta property="og:type" content="website" />' +
  '<meta property="og:image:alt" content="Generic og image alt" />' +
  '<meta name="twitter:card" content="summary_large_image" />' +
  '<meta name="twitter:title" content="Generic twitter title" />' +
  '<meta name="twitter:description" content="Generic twitter description" />' +
  '<meta name="twitter:image:alt" content="Generic twitter image alt" />' +
  '<link rel="canonical" href="https://mattbutlerengineering.com/hospitality"></head>' +
  '<body><script src="/a.js"></script></body></html>';

function venue(overrides = {}) {
  return {
    name: "Casa Rosa",
    slug: "casa-rosa",
    ianaTimezone: "America/Los_Angeles",
    currencyCode: "USD",
    operatingHours: {
      monday: { open: "11:00", close: "22:00" },
      tuesday: { open: "11:00", close: "22:00", closed: true },
    },
    settings: {},
    deposit: {
      enabled: false,
      depositType: null,
      amountCents: null,
      freeCancellationHours: null,
      lateCancellationFeePercent: null,
      noShowFeePercent: null,
    },
    profile: {
      type: "casual",
      cuisines: ["Mexican", "Tapas"],
      address: {
        line1: "123 Main St",
        city: "Los Angeles",
        region: "CA",
        postalCode: "90012",
        country: "US",
      },
      website: "https://casa-rosa.example.com",
      description: "Family-owned Mexican tapas in the Arts District.",
    },
    ...overrides,
  };
}

describe("venueSlugFrom", () => {
  it.each([
    ["/v/casa-rosa", "casa-rosa"],
    ["/book/casa-rosa", "casa-rosa"],
    ["/timeline", null],
    ["/v/", null],
    ["/v/Casa-Rosa", null],
    ["/book/../../etc", null],
  ])("%s -> %s", (path, expected) => {
    expect(venueSlugFrom(path)).toBe(expected);
  });
});

describe("buildVenueMeta", () => {
  it("builds title, description and canonical from the venue profile", () => {
    const html = buildVenueMeta({
      venue: venue(),
      pageUrl: "https://eat-sheet.com/v/casa-rosa",
    });
    expect(html).toContain("<title>Casa Rosa</title>");
    expect(html).toContain(
      '<meta name="description" content="Family-owned Mexican tapas in the Arts District.">'
    );
    expect(html).toContain('<link rel="canonical" href="https://eat-sheet.com/v/casa-rosa">');
  });

  it("falls back to venue name only when the profile is empty — no undefined strings", () => {
    const html = buildVenueMeta({
      venue: venue({ profile: undefined }),
      pageUrl: "https://eat-sheet.com/v/casa-rosa",
    });
    expect(html).toContain("<title>Casa Rosa</title>");
    expect(html).toContain('<meta name="description" content="Reserve a table at Casa Rosa.">');
    expect(html).not.toContain("undefined");
  });

  it("escapes a venue name containing quotes and angle brackets", () => {
    const html = buildVenueMeta({
      venue: venue({ name: `Evil" onload="alert(1)"><script>x</script> & Co's` }),
      pageUrl: "https://eat-sheet.com/v/casa-rosa",
    });
    expect(html).not.toContain('"><script>x');
    expect(html).toContain(
      "Evil&quot; onload=&quot;alert(1)&quot;&gt;&lt;script&gt;x&lt;/script&gt; &amp; Co&#39;s"
    );
  });

  it("does not truncate a 280-char description mid-entity", () => {
    const longDescription = `${"a".repeat(278)}&b`; // 280 raw chars, "&" escapes to "&amp;"
    expect(longDescription).toHaveLength(280);
    const html = buildVenueMeta({
      venue: venue({ profile: { description: longDescription } }),
      pageUrl: "https://eat-sheet.com/v/casa-rosa",
    });
    expect(html).toContain(`${"a".repeat(278)}&amp;b`);
  });
});

describe("buildVenueJsonLd", () => {
  it("builds a valid Restaurant JSON-LD with name, address, hours, reservations and cuisine", () => {
    const jsonLd = JSON.parse(buildVenueJsonLd(venue()));
    expect(jsonLd["@context"]).toBe("https://schema.org");
    expect(jsonLd["@type"]).toBe("Restaurant");
    expect(jsonLd.name).toBe("Casa Rosa");
    expect(jsonLd.address).toEqual({
      "@type": "PostalAddress",
      streetAddress: "123 Main St",
      addressLocality: "Los Angeles",
      addressRegion: "CA",
      postalCode: "90012",
      addressCountry: "US",
    });
    expect(jsonLd.acceptsReservations).toBe(true);
    expect(jsonLd.servesCuisine).toEqual(["Mexican", "Tapas"]);
    expect(jsonLd.openingHoursSpecification).toEqual([
      {
        "@type": "OpeningHoursSpecification",
        dayOfWeek: "https://schema.org/Monday",
        opens: "11:00",
        closes: "22:00",
      },
    ]);
  });

  it("omits closed days from openingHoursSpecification", () => {
    const jsonLd = JSON.parse(buildVenueJsonLd(venue()));
    const days = jsonLd.openingHoursSpecification.map((d) => d.dayOfWeek);
    expect(days).not.toContain("https://schema.org/Tuesday");
  });

  it("omits address, servesCuisine and openingHoursSpecification when absent — no nulls", () => {
    const jsonLd = JSON.parse(
      buildVenueJsonLd(venue({ profile: undefined, operatingHours: null }))
    );
    expect(jsonLd.address).toBeUndefined();
    expect(jsonLd.servesCuisine).toBeUndefined();
    expect(jsonLd.openingHoursSpecification).toBeUndefined();
    expect(jsonLd.acceptsReservations).toBe(true);
    expect(jsonLd.name).toBe("Casa Rosa");
  });

  it("escapes a </script> breakout attempt in the venue name", () => {
    const raw = buildVenueJsonLd(venue({ name: `Casa</script><script>alert(1)</script>` }));
    expect(raw).not.toContain("</script>");
    expect(JSON.parse(raw).name).toContain("Casa");
  });
});

const countOf = (haystack, needle) => haystack.split(needle).length - 1;

describe("injectVenueMeta", () => {
  let fetchSpy;
  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, "fetch");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  const mockVenue = (data, status = 200) =>
    fetchSpy.mockResolvedValue(
      new Response(JSON.stringify({ data }), {
        status,
        headers: { "Content-Type": "application/json" },
      })
    );

  function env() {
    return { API_ORIGIN: "https://api.mattbutlerengineering.com" };
  }

  it("replaces title/description/canonical and injects Restaurant JSON-LD", async () => {
    mockVenue(venue());
    const response = await injectVenueMeta(
      new Response(SHELL_HTML, { headers: { "Content-Type": "text/html" } }),
      {
        slug: "casa-rosa",
        env: env(),
        url: new URL("https://eat-sheet.com/v/casa-rosa"),
      }
    );
    const html = await response.text();
    expect(html).toContain("<title>Casa Rosa</title>");
    expect(html).not.toContain("Generic shell description");
    expect(html).toContain('<link rel="canonical" href="https://eat-sheet.com/v/casa-rosa">');
    expect(html).toContain('<script type="application/ld+json">');
    expect(fetchSpy.mock.calls[0][0]).toBe(
      "https://api.mattbutlerengineering.com/public/v1/venues/casa-rosa"
    );
  });

  it("replaces the generic og: title/description/url with the venue's own (#12561)", async () => {
    mockVenue(venue());
    const response = await injectVenueMeta(
      new Response(SHELL_HTML, { headers: { "Content-Type": "text/html" } }),
      {
        slug: "casa-rosa",
        env: env(),
        url: new URL("https://eat-sheet.com/v/casa-rosa"),
      }
    );
    const html = await response.text();
    expect(html).not.toMatch(/Generic og (title|description)/);
    expect(countOf(html, 'property="og:title"')).toBe(1);
    expect(countOf(html, 'property="og:description"')).toBe(1);
    expect(countOf(html, 'property="og:url"')).toBe(1);
    expect(countOf(html, "<title>")).toBe(1);
    expect(html).toContain('<meta property="og:title" content="Casa Rosa">');
    expect(html).toContain('<meta property="og:url" content="https://eat-sheet.com/v/casa-rosa">');
    expect(html).toMatch(/<meta property="og:description" content="[^"]+">/);
    expect(html).toContain('<meta property="og:type" content="website" />');
  });

  it("replaces the generic twitter: title and description with the venue's own (#12585)", async () => {
    mockVenue(venue());
    const response = await injectVenueMeta(
      new Response(SHELL_HTML, { headers: { "Content-Type": "text/html" } }),
      { slug: "casa-rosa", env: env(), url: new URL("https://eat-sheet.com/v/casa-rosa") }
    );
    const html = await response.text();
    expect(html).not.toMatch(/Generic twitter (title|description)/);
    expect(countOf(html, 'name="twitter:title"')).toBe(1);
    expect(countOf(html, 'name="twitter:description"')).toBe(1);
    expect(html).toContain('<meta name="twitter:title" content="Casa Rosa">');
    expect(html).toContain(
      '<meta name="twitter:description" content="Family-owned Mexican tapas in the Arts District.">'
    );
  });

  it("keeps the shell's image alt text and card type (#12585)", async () => {
    mockVenue(venue());
    const response = await injectVenueMeta(
      new Response(SHELL_HTML, { headers: { "Content-Type": "text/html" } }),
      { slug: "casa-rosa", env: env(), url: new URL("https://eat-sheet.com/v/casa-rosa") }
    );
    const html = await response.text();
    expect(html).toContain('content="Generic og image alt"');
    expect(html).toContain('content="Generic twitter image alt"');
    expect(html).toContain('content="summary_large_image"');
  });

  it("escapes a hostile name and long description in every card attribute (#12585)", async () => {
    const hostile = `"><script>alert('x')</script>`;
    mockVenue(venue({ name: hostile, profile: { description: hostile + "a".repeat(300) } }));
    const response = await injectVenueMeta(
      new Response(SHELL_HTML, { headers: { "Content-Type": "text/html" } }),
      { slug: "casa-rosa", env: env(), url: new URL("https://eat-sheet.com/v/casa-rosa") }
    );
    const html = await response.text();
    const escaped = "&quot;&gt;&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;";
    for (const key of ["og:title", "twitter:title"]) {
      expect(html).toContain(`="${key}" content="${escaped}">`);
    }
    for (const key of ["og:description", "twitter:description"]) {
      expect(html).toContain(`="${key}" content="${escaped}${"a".repeat(300)}">`);
    }
    expect(html).not.toContain("<script>alert");
  });

  it("scopes the title strip to the document head, not inline SVG titles (#12561)", async () => {
    mockVenue(venue());
    const onSpy = vi.spyOn(MockHTMLRewriter.prototype, "on");
    await injectVenueMeta(new Response(SHELL_HTML, { headers: { "Content-Type": "text/html" } }), {
      slug: "casa-rosa",
      env: env(),
      url: new URL("https://eat-sheet.com/v/casa-rosa"),
    });
    const selectors = onSpy.mock.calls.map((c) => c[0]);
    expect(selectors).toContain("head > title");
    expect(selectors).not.toContain("title");
  });

  it("fetches the public venue payload with a short edge cache", async () => {
    mockVenue(venue());
    await injectVenueMeta(new Response(SHELL_HTML, { headers: { "Content-Type": "text/html" } }), {
      slug: "casa-rosa",
      env: env(),
      url: new URL("https://eat-sheet.com/v/casa-rosa"),
    });
    expect(fetchSpy.mock.calls[0][1].cf).toEqual({ cacheTtl: 60, cacheEverything: true });
  });

  it.each([
    ["404 (unknown slug)", () => mockVenue({}, 404)],
    ["network error", () => fetchSpy.mockRejectedValue(new Error("boom"))],
    ["malformed JSON", () => fetchSpy.mockResolvedValue(new Response("<html>", { status: 200 }))],
    ["unexpected shape", () => mockVenue({ slug: "casa-rosa" })],
  ])("serves the unmodified shell on %s, never a 5xx", async (_label, arrange) => {
    arrange();
    const original = new Response(SHELL_HTML, {
      status: 200,
      headers: { "Content-Type": "text/html" },
    });
    const response = await injectVenueMeta(original, {
      slug: "casa-rosa",
      env: env(),
      url: new URL("https://eat-sheet.com/v/casa-rosa"),
    });
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain("Hospitality — Matt Butler Engineering");
  });

  it("aborts a hung venue fetch via its timeout signal and serves the unmodified shell", async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => {
      const controller = new globalThis.AbortController();
      globalThis.setTimeout(() => controller.abort(), 10);
      return controller.signal;
    });
    fetchSpy.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => reject(new Error("aborted")));
        })
    );
    const response = await injectVenueMeta(
      new Response(SHELL_HTML, { status: 200, headers: { "Content-Type": "text/html" } }),
      { slug: "casa-rosa", env: env(), url: new URL("https://eat-sheet.com/v/casa-rosa") }
    );
    expect(timeoutSpy).toHaveBeenCalledWith(1500);
    expect(await response.text()).toContain("Hospitality — Matt Butler Engineering");
  }, 2000);
});
