/**
 * Crawler-visible title, description and Restaurant JSON-LD for the public
 * venue page, /v/:slug and /book/:slug (The Marquee, #12539).
 *
 * An SPA shell gives crawlers nothing, so without this a venue's public page
 * is invisible to search. The edge fetches the public venue payload and
 * rewrites the head with the venue's own identity.
 *
 * Fail-open: any failure to fetch or parse the venue yields the unmodified
 * SPA shell — the page itself is always served, never a 5xx.
 */

const VENUE_PAGE_PATH = /^\/v\/([a-z0-9][a-z0-9-]{0,63})$/;
const BOOKING_PAGE_PATH = /^\/book\/([a-z0-9][a-z0-9-]{0,63})$/;
const VENUE_FETCH_TIMEOUT_MS = 1500;
// Short edge cache: the public venue payload changes rarely within a day,
// but a crawler or link-preview bot hitting this path should see an owner's
// edit within a minute rather than caching it for the HTML's own lifetime.
const VENUE_CACHE_TTL_SECONDS = 60;

const DAY_NAMES = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const SCHEMA_DAY_NAME = {
  monday: "Monday",
  tuesday: "Tuesday",
  wednesday: "Wednesday",
  thursday: "Thursday",
  friday: "Friday",
  saturday: "Saturday",
  sunday: "Sunday",
};

/** The venue slug from a hospitality-relative path ("/v/<slug>" or "/book/<slug>"), or null. */
function venueSlugFrom(strippedPath) {
  const match = VENUE_PAGE_PATH.exec(strippedPath) ?? BOOKING_PAGE_PATH.exec(strippedPath);
  return match ? match[1] : null;
}

/** Escape a value for use inside a double- or single-quoted HTML attribute, or as text content. */
function escapeAttr(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Fetch the public venue payload. Resolves to the `PublicVenueConfig` for a
 * known venue, or null for anything else (missing, malformed, slow).
 */
async function fetchVenue(slug, env) {
  try {
    const response = await fetch(`${env.API_ORIGIN}/public/v1/venues/${encodeURIComponent(slug)}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(VENUE_FETCH_TIMEOUT_MS),
      cf: { cacheTtl: VENUE_CACHE_TTL_SECONDS, cacheEverything: true },
    });
    if (!response.ok) return null;
    const data = (await response.json())?.data;
    if (typeof data?.name !== "string" || data.name.length === 0) return null;
    return data;
  } catch (error) {
    console.error("Venue meta fetch failed:", error.message);
    return null;
  }
}

/**
 * The title/description/canonical, og: title/description/url and twitter: title/description HTML to inject, built from the venue's
 * own identity. An empty profile falls back to the venue name alone — never
 * an `undefined` string from a missing field.
 *
 * @param {{ venue: object, pageUrl: string }} input
 */
function buildVenueMeta({ venue, pageUrl }) {
  const description = venue.profile?.description || `Reserve a table at ${venue.name}.`;
  const title = escapeAttr(venue.name);
  const d = escapeAttr(description);
  const href = escapeAttr(pageUrl);
  return [
    `<title>${title}</title>`,
    `<meta name="description" content="${d}">`,
    `<link rel="canonical" href="${href}">`,
    `<meta property="og:title" content="${title}">`,
    `<meta property="og:description" content="${d}">`,
    `<meta property="og:url" content="${href}">`,
    `<meta name="twitter:title" content="${title}">`,
    `<meta name="twitter:description" content="${d}">`,
  ].join("");
}

/** schema.org PostalAddress from a VenueProfile address, or undefined when absent. */
function buildAddress(address) {
  if (!address) return undefined;
  return {
    "@type": "PostalAddress",
    streetAddress: address.line2 ? `${address.line1}, ${address.line2}` : address.line1,
    addressLocality: address.city,
    addressRegion: address.region,
    postalCode: address.postalCode,
    addressCountry: address.country,
  };
}

/** schema.org OpeningHoursSpecification list from OperatingHours, or undefined when absent/empty. */
function buildOpeningHoursSpecification(operatingHours) {
  if (!operatingHours) return undefined;
  const spec = DAY_NAMES.filter((day) => operatingHours[day] && !operatingHours[day].closed).map(
    (day) => ({
      "@type": "OpeningHoursSpecification",
      dayOfWeek: `https://schema.org/${SCHEMA_DAY_NAME[day]}`,
      opens: operatingHours[day].open,
      closes: operatingHours[day].close,
    })
  );
  return spec.length > 0 ? spec : undefined;
}

/**
 * Restaurant JSON-LD for the venue, as a `<script type="application/ld+json">`
 * body (not the tag itself). `JSON.stringify` drops `undefined`-valued keys,
 * so an absent address/hours/cuisine list is simply omitted — never `null`.
 * Every `<` is escaped to `<` so a venue name containing `</script>`
 * cannot break out of the script element.
 *
 * @param {object} venue A `PublicVenueConfig`.
 */
function buildVenueJsonLd(venue) {
  const profile = venue.profile ?? {};
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Restaurant",
    name: venue.name,
    address: buildAddress(profile.address),
    openingHoursSpecification: buildOpeningHoursSpecification(venue.operatingHours),
    // This edge router only ever serves venues that take bookings through
    // the hospitality app, so this is always true rather than a stored field.
    acceptsReservations: true,
    servesCuisine: profile.cuisines?.length ? profile.cuisines : undefined,
  };
  return JSON.stringify(jsonLd).replace(/</g, "\\u003c");
}

/**
 * Replace the page's own title/description/canonical with venue-specific
 * ones and inject Restaurant JSON-LD. Never throws: on any failure the
 * original response is returned unchanged.
 *
 * @param {Response} response The hospitality HTML response (200, text/html).
 * @param {object} ctx
 * @param {string} ctx.slug Venue slug from the path.
 * @param {object} ctx.env Worker env (API_ORIGIN).
 * @param {URL} ctx.url The public request URL.
 */
async function injectVenueMeta(response, ctx) {
  try {
    const { slug, env, url } = ctx;
    const venue = await fetchVenue(slug, env);
    if (!venue) return response;
    const meta = buildVenueMeta({ venue, pageUrl: `${url.origin}${url.pathname}` });
    const jsonLd = buildVenueJsonLd(venue);
    const inject = `${meta}<script type="application/ld+json">${jsonLd}</script>`;
    const strip = { element: (el) => el.remove() };
    return new HTMLRewriter()
      .on("head > title", strip)
      .on('meta[property="og:title"]', strip)
      .on('meta[property="og:description"]', strip)
      .on('meta[property="og:url"]', strip)
      .on('meta[name="twitter:title"]', strip)
      .on('meta[name="twitter:description"]', strip)
      .on('meta[name="description"]', strip)
      .on('link[rel="canonical"]', strip)
      .on("head", { element: (el) => el.append(inject, { html: true }) })
      .transform(response);
  } catch (error) {
    console.error("Venue meta injection failed:", error.message);
    return response;
  }
}

export { venueSlugFrom, buildVenueMeta, buildVenueJsonLd, injectVenueMeta };
