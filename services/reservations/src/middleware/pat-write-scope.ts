/**
 * What a write-scoped personal access token may send (#9778): it may only move
 * a booking and pause or resume tables. Each check is an allowlist, so a field
 * nobody named here is refused.
 */

type Body = Record<string, unknown>;

const isPlainObject = (value: unknown): value is Body =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** True when `value` is an object whose keys are all in `allowed`. */
const onlyKeys = (value: unknown, allowed: ReadonlySet<string>): value is Body =>
  isPlainObject(value) && Object.keys(value).every((key) => allowed.has(key));

/** A token may only move a booking: date, time, table, party size. */
const MOVE_BOOKING_FIELDS = new Set(["date", "startTime", "endTime", "tableId", "partySize"]);

/** An absent body sends no field. */
export const isBookingMove = (body: unknown): boolean =>
  body === undefined || body === null || onlyKeys(body, MOVE_BOOKING_FIELDS);

/** Exactly the rule `pause_tables` sends: named tables, whole service days, no extras. */
const TABLE_PAUSE_RULE_FIELDS = new Set([
  "id",
  "kind",
  "targetKind",
  "tableIds",
  "startsOn",
  "endsOn",
  "window",
]);

const isTablePauseRule = (rule: unknown): boolean =>
  onlyKeys(rule, TABLE_PAUSE_RULE_FIELDS) &&
  rule.kind === "closure" &&
  rule.targetKind === "tables" &&
  Array.isArray(rule.tableIds) &&
  rule.tableIds.length > 0 &&
  (rule.window === undefined || rule.window === null);

const PAUSE_BODY_FIELDS = new Set(["expectedVersion", "rule", "decisions"]);

/** `POST …/closures`: a V1 table pause, with no decision on any booking. */
export const isTablePauseSave = (body: unknown): boolean =>
  onlyKeys(body, PAUSE_BODY_FIELDS) &&
  isTablePauseRule(body.rule) &&
  (body.decisions === undefined || (Array.isArray(body.decisions) && body.decisions.length === 0));

/**
 * Exactly the V2 block `pause_tables` sends (ADR-041 Stage 4, #12838):
 * non-windowed, non-repeating `AvailabilityBlock(targetKind: "table")` with
 * at least one table and no extras. Rejects all other block targets and all
 * `DateException`s.
 */
const TABLE_PAUSE_BLOCK_V2_FIELDS = new Set([
  "id",
  "targetKind",
  "tableIds",
  "startsOn",
  "endsOn",
  "repeatWeekdays",
  "excludedDates",
  "window",
  "source",
]);

const isTablePauseBlockV2 = (block: unknown): boolean =>
  onlyKeys(block, TABLE_PAUSE_BLOCK_V2_FIELDS) &&
  block.targetKind === "table" &&
  Array.isArray(block.tableIds) &&
  block.tableIds.length > 0 &&
  (block.window === undefined || block.window === null) &&
  (block.repeatWeekdays === undefined ||
    (Array.isArray(block.repeatWeekdays) && block.repeatWeekdays.length === 0)) &&
  (block.excludedDates === undefined ||
    (Array.isArray(block.excludedDates) && block.excludedDates.length === 0)) &&
  (block.source === undefined || block.source === "manual" || block.source === "pause");

const TABLE_PAUSE_TARGET_V2_FIELDS = new Set(["kind", "block"]);

const isTablePauseTargetV2 = (target: unknown): boolean =>
  onlyKeys(target, TABLE_PAUSE_TARGET_V2_FIELDS) &&
  target.kind === "block" &&
  isTablePauseBlockV2(target.block);

const PAUSE_BODY_V2_FIELDS = new Set(["expectedVersion", "target", "decisions"]);

/** `POST …/availability/v2/closures`: a V2 table-block pause with no decisions. */
export const isTablePauseSaveV2 = (body: unknown): boolean =>
  onlyKeys(body, PAUSE_BODY_V2_FIELDS) &&
  isTablePauseTargetV2(body.target) &&
  (body.decisions === undefined || (Array.isArray(body.decisions) && body.decisions.length === 0));

const RESUME_BODY_FIELDS = new Set(["tellCancelledGuests", "seen"]);

/**
 * `DELETE …/closures/:ruleId` and `DELETE …/availability/v2/closures/:ruleId`:
 * the whole rule/block, telling no guest (a table pause saves only when no
 * booking sits on its tables). The stored block's own shape is checked by the
 * route via `isTablePause` in the venue's context.
 */
export const isTablePauseResume = (body: unknown): boolean =>
  onlyKeys(body, RESUME_BODY_FIELDS) && body.tellCancelledGuests === false;
