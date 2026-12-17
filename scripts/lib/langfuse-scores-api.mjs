/**
 * Langfuse scores read API, shared by `langfuse-release-gate.mjs` and the
 * langfuse-triage skill. The v2 scores list was retired (HTTP 410, #12643);
 * the v3 list returns a polymorphic `value` (boolean for BOOLEAN scores) and
 * carries the trace id on `subject` (requested with `fields=subject`), paged by
 * an opaque `meta.cursor`.
 */

const PUBLIC_API_PREFIX = "/api/public";
export const SCORES_PATH = `${PUBLIC_API_PREFIX}/v3/scores`;
const PAGE_LIMIT = 100;
/** Safety bound on pagination so a misbehaving cursor cannot loop forever. */
const MAX_PAGES = 20;

/** Boolean scores become 1/0 so downstream `value === 0` thumbs-down checks hold. */
function normalizeValue(value) {
  return typeof value === "boolean" ? Number(value) : value;
}

/** The owning trace id of a score, or undefined for session/experiment scores. */
function traceIdOf(subject) {
  if (!subject) return undefined;
  if (subject.kind === "trace") return subject.id;
  if (subject.kind === "observation") return subject.traceId ?? undefined;
  return undefined;
}

/**
 * @param {{ baseUrl: string, publicKey: string, secretKey: string, name: string,
 *   fromTimestamp: string, fetchImpl?: typeof fetch }} args
 * @returns {Promise<Array<{ traceId: string, name: string, value: number | string }>>}
 */
export async function fetchScores({
  baseUrl,
  publicKey,
  secretKey,
  name,
  fromTimestamp,
  fetchImpl = fetch,
}) {
  const auth = Buffer.from(`${publicKey}:${secretKey}`).toString("base64");
  const scores = [];
  let cursor;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const url = new URL(SCORES_PATH, baseUrl);
    url.searchParams.set("name", name);
    url.searchParams.set("fromTimestamp", fromTimestamp);
    url.searchParams.set("fields", "subject");
    url.searchParams.set("limit", String(PAGE_LIMIT));
    if (cursor) url.searchParams.set("cursor", cursor);
    const response = await fetchImpl(url, {
      headers: { authorization: `Basic ${auth}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      throw new Error(`Langfuse scores API error for "${name}": HTTP ${response.status}`);
    }
    const body = await response.json();
    for (const s of body.data ?? []) {
      const traceId = traceIdOf(s.subject);
      if (traceId) scores.push({ traceId, name: s.name, value: normalizeValue(s.value) });
    }
    cursor = body.meta?.cursor;
    if (!cursor) break;
  }
  return scores;
}
