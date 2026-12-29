import { randomUUID } from "node:crypto";
import { tool } from "ai";
import type { ToolSet } from "ai";
import { z } from "zod";
import type { FastifyBaseLogger } from "fastify";
import {
  TABLE_SHAPE_DEFAULTS,
  type FloorPlan,
  type FloorPlanProposal,
  type FloorPlanProposalRow,
  type FloorPlanSection,
  type Table,
} from "@mbe/types";
import { placeOnGrid, type PlacedRect, type PlanCanvas } from "./floor-plan-grid-placer.js";
import { calledBy, failureLog, refusalOf, type ApiClient } from "./gen-tool-support.js";

/**
 * The chat's floor plan editing tool. It writes nothing: it turns the model's
 * name-based changes into id-based rows, places new tables itself, has the
 * reservations service check them (`dryRun`), and returns the proposal. The
 * manager applies it from the editor, so there is no confirm bar.
 */
export const PROPOSE_FLOOR_PLAN_TOOL = "propose_floor_plan_changes";

/** The most rows one chat proposal may hold. */
const MAX_CHAT_ROWS = 40;
const VENUE_TABLES_PAGE = 100;
const DEFAULT_CANVAS: PlanCanvas = { width: 800, height: 600, gridSize: 20 };

const NO_PLAN_OPEN =
  "No floor plan is open. Tell the user to open the plan in the floor plan editor (Availability, then Floor plans) and ask again there.";
const TOO_MANY = `A proposal holds at most ${MAX_CHAT_ROWS} changes. Ask the user for a narrower request, such as one section at a time.`;
const UNAVAILABLE =
  "Editing the floor plan by chat is unavailable right now. Nothing was changed, and the floor plan editor works as before.";

const OpSchema = z.object({
  op: z.enum(["add", "update", "remove"]),
  table: z.string().min(1).optional().describe("update or remove: the table's name"),
  section: z
    .string()
    .min(1)
    .optional()
    .describe(
      "add: the section the new table goes in. update or remove with no table: every table in this section"
    ),
  seats: z.number().int().min(1).max(100).optional().describe("The table's seat count"),
  name: z.string().min(1).max(50).optional().describe("add: the name; update: the new name"),
  shape: z.enum(["rectangle", "circle", "square"]).optional(),
});
export type Op = z.infer<typeof OpSchema>;

interface PlanState {
  readonly plan: FloorPlan;
  readonly tables: readonly Table[];
  readonly sections: readonly FloorPlanSection[];
  readonly venueNames: readonly string[];
}

/** A problem with the request, worded for the model to put to the user. */
class OpError extends Error {}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function sectionNamed(state: PlanState, name: string): FloorPlanSection {
  const found = calledBy(name, state.sections, (s) => s.name);
  if (found.length === 1) return found[0]!;
  const names = state.sections.map((s) => s.name).join(", ") || "none";
  throw new OpError(
    found.length === 0
      ? `No section called ${name} on this floor plan. The sections are: ${names}.`
      : `${found.length} sections are called ${name}. Ask which tables the user means.`
  );
}

/** The tables an update or remove names: one by name, or a whole section. */
function targets(state: PlanState, op: Op): readonly Table[] {
  if (op.table !== undefined) {
    const found = calledBy(op.table, state.tables, (t) => t.name);
    if (found.length === 1) return found;
    const names = state.tables.map((t) => t.name).join(", ") || "none";
    throw new OpError(
      found.length === 0
        ? `No table called ${op.table} on this floor plan. The tables are: ${names}.`
        : `${found.length} tables are called ${op.table}. Ask which one the user means.`
    );
  }
  if (op.section === undefined) {
    throw new OpError("Ask the user which table or section to change.");
  }
  const { id, name } = sectionNamed(state, op.section);
  const inSection = state.tables.filter((t) => t.sectionId === id);
  if (inSection.length === 0) throw new OpError(`The section ${name} has no tables.`);
  return inSection;
}

type ChangeRow = Exclude<FloorPlanProposalRow, { op: "add" }>;

/** The row that changes `table` as asked, or null when it is already that way. */
function updateRow(op: Op, table: Table): ChangeRow | null {
  const changes = {
    ...(op.seats !== undefined && op.seats !== table.capacity ? { seats: op.seats } : {}),
    ...(op.name !== undefined && op.name !== table.name ? { name: op.name } : {}),
    ...(op.shape !== undefined && op.shape !== table.shapeMetadata?.shape
      ? { shape: op.shape }
      : {}),
  };
  if (Object.keys(changes).length === 0) return null;
  return { op: "update", tableId: table.id, baseUpdatedAt: table.updatedAt, ...changes };
}

function canvasOf(plan: FloorPlan): PlanCanvas {
  const layout = (plan.layoutJson ?? {}) as Partial<PlanCanvas>;
  return {
    width: layout.width ?? DEFAULT_CANVAS.width,
    height: layout.height ?? DEFAULT_CANVAS.height,
    gridSize: layout.gridSize ?? DEFAULT_CANVAS.gridSize,
  };
}

function nextTableName(taken: readonly string[]): string {
  let n = 1;
  while (taken.some((name) => same(name, `T${n}`))) n += 1;
  return `T${n}`;
}

/** The add row for `op`, on a free cell among `placed`, named clear of `taken`. */
function addRow(
  state: PlanState,
  op: Op,
  placed: readonly PlacedRect[],
  taken: readonly string[]
): Extract<FloorPlanProposalRow, { op: "add" }> {
  if (op.seats === undefined) throw new OpError("Ask the user how many seats the new table has.");
  const shape = op.shape ?? "rectangle";
  const size = TABLE_SHAPE_DEFAULTS[shape];
  const spot = placeOnGrid(canvasOf(state.plan), size, placed);
  if (!spot) {
    throw new OpError(
      "There is no free space on this floor plan for another table. Tell the user to make room in the editor first."
    );
  }
  return {
    op: "add",
    name: op.name ?? nextTableName(taken),
    seats: op.seats,
    shape,
    ...spot,
    ...size,
    ...(op.section === undefined ? {} : { sectionId: sectionNamed(state, op.section).id }),
  };
}

/**
 * One row per table. The ops are merged before they are compared with the table,
 * so a later change can undo an earlier one; a remove wins.
 */
function changeRows(state: PlanState, ops: readonly Op[]): ChangeRow[] {
  const asked = ops
    .filter((op) => op.op !== "add")
    .flatMap((op) => targets(state, op).map((table) => ({ op, table })));
  const byTable = asked.reduce((merged, { op, table }) => {
    const earlier = merged.get(table.id)?.op;
    if (earlier?.op === "remove") return merged;
    const next = op.op === "update" ? { ...earlier, ...op } : op;
    return new Map([...merged, [table.id, { table, op: next }]]);
  }, new Map<string, { readonly table: Table; readonly op: Op }>());
  return [...byTable.values()].flatMap(({ op, table }) => {
    if (op.op === "remove") {
      return [{ op: "remove" as const, tableId: table.id, baseUpdatedAt: table.updatedAt }];
    }
    const row = updateRow(op, table);
    return row ? [row] : [];
  });
}

function buildRows(state: PlanState, ops: readonly Op[]): FloorPlanProposalRow[] {
  const changes = changeRows(state, ops);
  // A removed table still takes its space: the manager may uncheck the remove.
  const standing = state.tables.flatMap((t) => (t.shapeMetadata ? [t.shapeMetadata] : []));
  // An unnamed add keeps clear of the names other ops ask for, earlier or later.
  const taken = [...state.venueNames, ...ops.flatMap((op) => (op.name ? [op.name] : []))];
  const adds = ops
    .filter((op) => op.op === "add")
    .reduce<Extract<FloorPlanProposalRow, { op: "add" }>[]>(
      (done, op) => [
        ...done,
        addRow(state, op, [...standing, ...done], [...taken, ...done.map((r) => r.name)]),
      ],
      []
    );
  return [...changes, ...adds];
}

/** Every table of the venue: a name is unique across all of them, not one page. */
async function venueTables(api: ApiClient, venueId: string): Promise<readonly Table[]> {
  const read = (page: number) => api.tables.list({ venueId, page, limit: VENUE_TABLES_PAGE });
  const first = await read(1);
  const rest = await Promise.all(
    Array.from({ length: Math.max(first.pagination.totalPages - 1, 0) }, (_, i) => read(i + 2))
  );
  return [first, ...rest].flatMap((page) => page.data);
}

async function readPlan(
  api: ApiClient,
  venueId: string,
  floorPlanId: string
): Promise<PlanState | null> {
  const plan = await api.floorPlans.getById(floorPlanId);
  if (plan.venueId !== venueId) return null;
  const [sections, allTables] = await Promise.all([
    api.floorPlanSections.list(venueId, floorPlanId),
    venueTables(api, venueId),
  ]);
  const tables = plan.tables ?? [];
  return {
    plan,
    tables,
    sections,
    venueNames: [...allTables, ...tables].map((t) => t.name),
  };
}

const refused = (error: string) => ({ executed: false, proposalRejected: true, error }) as const;

export type ProposalToolResult =
  | { readonly ok: true; readonly proposal: FloorPlanProposal }
  | {
      readonly executed: false;
      readonly proposalRejected: true;
      readonly error?: string;
      readonly nothingToChange?: true;
    };

/** What the model is told: counts and table names, never a booking's guest. */
function summaryForModel(output: ProposalToolResult) {
  if (typeof output !== "object" || output === null || !("ok" in output) || !output.proposal) {
    return output;
  }
  const { rows, blocked } = output.proposal;
  return {
    proposed: rows.length,
    blocked: blocked.map((b) => ({
      table: b.tableName,
      reason: b.reason,
      upcomingBookings: b.bookings.length,
    })),
    next: "The changes are shown beside the plan. Nothing is saved until the user presses Apply there.",
  };
}

export interface ProposalScope {
  readonly venueId?: string | undefined;
  readonly floorPlanId?: string | undefined;
}

/**
 * Turns name-based `ops` into a checked, unsaved proposal on the open plan. The one
 * path to a proposal: the chat tool and the image import both end here, so a proposal
 * is previewed and applied the same way whatever produced it.
 */
export async function proposeFloorPlanOps(
  log: FastifyBaseLogger,
  api: ApiClient,
  { venueId, floorPlanId }: ProposalScope,
  ops: readonly Op[]
): Promise<ProposalToolResult> {
  if (!venueId || !floorPlanId) return refused(NO_PLAN_OPEN);
  if (ops.length > MAX_CHAT_ROWS) return refused(TOO_MANY);
  log.info({ venueId, floorPlanId }, `${PROPOSE_FLOOR_PLAN_TOOL} tool called`);
  try {
    const state = await readPlan(api, venueId, floorPlanId);
    if (!state) return refused(NO_PLAN_OPEN);
    const rows = buildRows(state, ops);
    if (rows.length === 0) {
      return { executed: false, proposalRejected: true, nothingToChange: true };
    }
    if (rows.length > MAX_CHAT_ROWS) return refused(TOO_MANY);
    const { blocked } = await api.floorPlans.propose(floorPlanId, { rows, dryRun: true });
    return { ok: true, proposal: { proposalId: randomUUID(), floorPlanId, rows, blocked } };
  } catch (err) {
    if (err instanceof OpError) return refused(err.message);
    log.error({ ...failureLog(err), venueId }, `${PROPOSE_FLOOR_PLAN_TOOL} failed`);
    return refused(refusalOf(err)?.detail ?? UNAVAILABLE);
  }
}

export function createFloorPlanProposalTool(
  log: FastifyBaseLogger,
  api: ApiClient,
  scope: ProposalScope
): ToolSet {
  return {
    [PROPOSE_FLOOR_PLAN_TOOL]: tool({
      description:
        "Propose table changes on the floor plan the user has open: add, change (seats, name, shape) or remove tables. Saves nothing: the user reviews the proposal beside the plan and applies it there. Put every change the user wants in one call; a new call replaces the open proposal. New tables are placed for you.",
      inputSchema: z.object({ ops: z.array(OpSchema).min(1) }),
      execute: ({ ops }) => proposeFloorPlanOps(log, api, scope, ops),
      toModelOutput: ({ output }) => ({
        type: "json",
        value: summaryForModel(output),
      }),
    }),
  };
}
