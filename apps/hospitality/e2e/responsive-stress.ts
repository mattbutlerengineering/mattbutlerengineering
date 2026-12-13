/**
 * Stress data for the responsive audit (ADR-055). Fixtures hold three or four
 * rows, so a list that grows (200 reservations, a guest with a 90-character
 * name) never reached the layout. Installed as an init script: it wraps
 * `window.fetch` and inflates each JSON response before the app reads it.
 *
 * Heuristic, report-only: it grows arrays of objects found at the top of the
 * body or one envelope level down (`{ data: [...] }`), skips calendar-shaped
 * arrays, suffixes ids so keys stay unique, and swaps long text into name-like
 * fields on every third clone. A page that cannot cope with the data fails its
 * own render, which the audit reports as a failed capture.
 */
export const STRESS_ROWS = 150;

export const installStressData = (rows: number): void => {
  const NAME_KEYS = /^(name|guestName|title|label|email|notes|description|displayName)$/;
  const CALENDAR_KEYS = /^(days|hours|weekdays|slots|periods|dates|months|weeks)$/i;
  const LONG_NAME = "Bartholomew-Featherstonehaugh-Montgomery-Wolfeschlegelsteinhausen";
  const LONG_TEXT =
    "Allergic to shellfish and tree nuts, celebrating a twenty-fifth anniversary, " +
    "prefers the quiet corner booth by the window, will arrive ten minutes late with a stroller";
  const clone = (item: Record<string, unknown>, i: number): Record<string, unknown> => {
    const copy: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(item)) {
      if (typeof v === "string" && /(^|_)id$|Id$/.test(k)) copy[k] = `${v}-${i}`;
      else if (typeof v === "string" && NAME_KEYS.test(k) && i % 3 === 0)
        copy[k] =
          k === "email"
            ? `${LONG_NAME.toLowerCase()}@example-restaurant-group.com`
            : k === "notes" || k === "description"
              ? LONG_TEXT
              : LONG_NAME;
      else copy[k] = v;
    }
    return copy;
  };
  const grow = (list: unknown[]): unknown[] => {
    const objs = list.filter(
      (x): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x)
    );
    if (objs.length === 0 || objs.length !== list.length || list.length >= rows) return list;
    return Array.from({ length: rows }, (_, i) =>
      i < objs.length ? objs[i] : clone(objs[i % objs.length]!, i)
    );
  };
  const inflate = (body: unknown, depth: number, key = ""): unknown => {
    if (Array.isArray(body)) return depth <= 2 && !CALENDAR_KEYS.test(key) ? grow(body) : body;
    if (body === null || typeof body !== "object" || depth >= 2) return body;
    return Object.fromEntries(Object.entries(body).map(([k, v]) => [k, inflate(v, depth + 1, k)]));
  };
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const res = await realFetch(input, init);
    if (!(res.headers.get("content-type") ?? "").includes("application/json")) return res;
    try {
      const body: unknown = await res.clone().json();
      const headers = new Headers(res.headers);
      headers.delete("content-length");
      return new Response(JSON.stringify(inflate(body, 0)), {
        status: res.status,
        statusText: res.statusText,
        headers,
      });
    } catch {
      return res;
    }
  };
};
