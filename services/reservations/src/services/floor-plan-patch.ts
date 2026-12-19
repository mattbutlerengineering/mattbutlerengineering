/**
 * Pure floor-plan patch validator (#10620, slice 1).
 *
 * Takes the current tables, upcoming bookings and a proposed patch, and
 * returns a preview diff plus every reason the patch cannot be applied. It
 * performs no I/O and never mutates its input: the caller (a future chat
 * tool) shows the diff, then applies it only after approval (ADR-052).
 *
 * Settled rules (issue #10620): the whole proposal is refused while any op
 * is blocked; moving or removing a table with upcoming bookings is blocked
 * and the bookings are listed; seats may not drop below an upcoming party.
 */

export interface Position {
  readonly x: number;
  readonly y: number;
}

export interface FloorPlanTableState {
  readonly id: string;
  readonly name: string;
  readonly seats: number;
  readonly section: string | null;
  readonly position: Position;
}

export interface TableBooking {
  readonly id: string;
  readonly tableId: string;
  readonly guestName: string | null;
  readonly partySize: number;
  readonly startTime: Date;
  readonly status: string;
}

export type NewTable = Omit<FloorPlanTableState, "id">;
export type TableChanges = Partial<Omit<FloorPlanTableState, "id">>;

export type FloorPlanOp =
  | { readonly op: "add"; readonly table: NewTable }
  | { readonly op: "remove"; readonly id: string }
  | { readonly op: "update"; readonly id: string; readonly changes: TableChanges };

export interface FloorPlanPatch {
  readonly ops: readonly FloorPlanOp[];
}

export type DiffEntry =
  | { readonly kind: "add"; readonly opIndex: number; readonly after: FloorPlanTableState }
  | {
      readonly kind: "remove";
      readonly opIndex: number;
      readonly id: string;
      readonly before: FloorPlanTableState;
    }
  | {
      readonly kind: "update";
      readonly opIndex: number;
      readonly id: string;
      readonly before: Partial<FloorPlanTableState>;
      readonly after: Partial<FloorPlanTableState>;
    };

export interface BlockedOp {
  readonly opIndex: number;
  readonly tableId: string;
  readonly reason: "has-upcoming-bookings" | "seats-below-party-size";
  readonly bookings: readonly TableBooking[];
}

export type InvalidCode =
  | "empty-patch"
  | "unknown-table"
  | "duplicate-name"
  | "invalid-seats"
  | "invalid-name"
  | "invalid-position";

export interface InvalidOp {
  readonly opIndex: number;
  readonly code: InvalidCode;
  readonly message: string;
}

export interface PatchValidation {
  readonly ok: boolean;
  readonly diff: readonly DiffEntry[];
  readonly blocked: readonly BlockedOp[];
  readonly invalid: readonly InvalidOp[];
  /** Tables as they would be after applying every non-invalid op. */
  readonly nextTables: readonly FloorPlanTableState[];
}

export interface ValidateInput {
  readonly tables: readonly FloorPlanTableState[];
  readonly bookings: readonly TableBooking[];
  readonly patch: FloorPlanPatch;
  readonly now: Date;
}

const INACTIVE_STATUSES: ReadonlySet<string> = new Set(["CANCELLED", "COMPLETED", "NO_SHOW"]);

const isUpcoming = (b: TableBooking, now: Date): boolean =>
  b.startTime.getTime() >= now.getTime() && !INACTIVE_STATUSES.has(b.status);

const samePosition = (a: Position, b: Position): boolean => a.x === b.x && a.y === b.y;

const validSeats = (n: number): boolean => Number.isInteger(n) && n >= 1;
const validPosition = (p: Position): boolean => Number.isFinite(p.x) && Number.isFinite(p.y);

function checkFields(
  fields: { name?: string; seats?: number; position?: Position },
  working: readonly FloorPlanTableState[],
  selfId: string | null,
  opIndex: number
): InvalidOp | null {
  if (fields.name !== undefined) {
    const name = fields.name.trim();
    if (name === "") return { opIndex, code: "invalid-name", message: "Table name is required." };
    const clash = working.some(
      (t) => t.id !== selfId && t.name.toLowerCase() === name.toLowerCase()
    );
    if (clash)
      return {
        opIndex,
        code: "duplicate-name",
        message: `A table named "${name}" already exists.`,
      };
  }
  if (fields.seats !== undefined && !validSeats(fields.seats)) {
    return {
      opIndex,
      code: "invalid-seats",
      message: "Seats must be a whole number of at least 1.",
    };
  }
  if (fields.position !== undefined && !validPosition(fields.position)) {
    return { opIndex, code: "invalid-position", message: "Position must be finite numbers." };
  }
  return null;
}

export function validateFloorPlanPatch(input: ValidateInput): PatchValidation {
  const { tables, bookings, patch, now } = input;
  if (patch.ops.length === 0) {
    return {
      ok: false,
      diff: [],
      blocked: [],
      invalid: [{ opIndex: -1, code: "empty-patch", message: "The patch has no changes." }],
      nextTables: tables,
    };
  }

  const upcomingFor = (tableId: string): readonly TableBooking[] =>
    bookings.filter((b) => b.tableId === tableId && isUpcoming(b, now));

  let working: readonly FloorPlanTableState[] = tables;
  const diff: DiffEntry[] = [];
  const blocked: BlockedOp[] = [];
  const invalid: InvalidOp[] = [];

  patch.ops.forEach((op, opIndex) => {
    if (op.op === "add") {
      const problem = checkFields(op.table, working, null, opIndex);
      if (problem) return void invalid.push(problem);
      const added: FloorPlanTableState = {
        ...op.table,
        name: op.table.name.trim(),
        id: `new-${opIndex}`,
      };
      working = [...working, added];
      diff.push({ kind: "add", opIndex, after: added });
      return;
    }

    const current = working.find((t) => t.id === op.id);
    if (!current) {
      return void invalid.push({
        opIndex,
        code: "unknown-table",
        message: `No table with id ${op.id}.`,
      });
    }
    const upcoming = upcomingFor(op.id);

    if (op.op === "remove") {
      if (upcoming.length > 0) {
        blocked.push({
          opIndex,
          tableId: op.id,
          reason: "has-upcoming-bookings",
          bookings: upcoming,
        });
      }
      working = working.filter((t) => t.id !== op.id);
      diff.push({ kind: "remove", opIndex, id: op.id, before: current });
      return;
    }

    const problem = checkFields(op.changes, working, op.id, opIndex);
    if (problem) return void invalid.push(problem);

    const moved =
      op.changes.position !== undefined && !samePosition(op.changes.position, current.position);
    if (moved && upcoming.length > 0) {
      blocked.push({
        opIndex,
        tableId: op.id,
        reason: "has-upcoming-bookings",
        bookings: upcoming,
      });
    }
    if (op.changes.seats !== undefined) {
      const seats = op.changes.seats;
      const tooBig = upcoming.filter((b) => b.partySize > seats);
      if (tooBig.length > 0) {
        blocked.push({
          opIndex,
          tableId: op.id,
          reason: "seats-below-party-size",
          bookings: tooBig,
        });
      }
    }

    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    for (const key of Object.keys(op.changes) as (keyof TableChanges)[]) {
      const next = op.changes[key];
      if (next === undefined) continue;
      before[key] = current[key];
      after[key] = key === "name" ? (next as string).trim() : next;
    }
    const updated = { ...current, ...after };
    working = working.map((t) => (t.id === op.id ? updated : t));
    diff.push({ kind: "update", opIndex, id: op.id, before, after });
  });

  return {
    ok: blocked.length === 0 && invalid.length === 0,
    diff,
    blocked,
    invalid,
    nextTables: working,
  };
}
