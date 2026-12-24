import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiClientError } from "@mbe/api-client";
import type { FloorPlanBlocked, FloorPlanProposal, FloorPlanProposalRow, Table } from "@mbe/types";
import { useFloorPlanProposal } from "../../../hooks/useFloorPlanProposal.js";
import { useApplyFloorPlanProposal } from "../../../hooks/useFloorPlans.js";
import { describeApiError } from "../../../lib/describe-api-error.js";
import { proposalGhosts, type TableGhost } from "./proposal-ghosts.js";

/** One row as the panel shows it. `index` is its place in the proposal. */
export interface ReviewRow {
  readonly index: number;
  readonly row: FloorPlanProposalRow;
  readonly table: Table | undefined;
  readonly checked: boolean;
  /** The table has changed since the proposal was made. */
  readonly changed: boolean;
  /** The table is no longer on this plan, so the row cannot be applied. */
  readonly gone: boolean;
}

export interface ProposalPanelModel {
  readonly rows: readonly ReviewRow[];
  readonly blocked: readonly (FloorPlanBlocked & { readonly removes: boolean })[];
  readonly applying: boolean;
  readonly error: string | null;
  /** The server found tables changed at apply time. */
  readonly staleNotice: boolean;
  readonly onToggle: (index: number, checked: boolean) => void;
  readonly onToggleAll: (checked: boolean) => void;
  readonly onHighlight: (index: number) => void;
  readonly onApply: () => void;
  readonly onDiscard: () => void;
}

/** The manager's choices on one proposal; a new proposal starts clean. */
interface Choices {
  readonly proposalId: string;
  readonly unchecked: ReadonlySet<number>;
  /** Table versions the manager has re-checked a changed row against. */
  readonly accepted: ReadonlyMap<string, string>;
  /** Blocked rows found at apply time, replacing the proposal's own. */
  readonly blocked: readonly FloorPlanBlocked[] | null;
  readonly highlighted: number | null;
  readonly error: string | null;
  readonly staleNotice: boolean;
}

const fresh = (proposalId: string): Choices => ({
  proposalId,
  unchecked: new Set(),
  accepted: new Map(),
  blocked: null,
  highlighted: null,
  error: null,
  staleNotice: false,
});

function reviewRows(
  proposal: FloorPlanProposal,
  tables: ReadonlyMap<string, Table>,
  choices: Choices,
  blocked: ReadonlySet<string>
): ReviewRow[] {
  return proposal.rows.flatMap((row, index) => {
    if (row.op !== "add" && blocked.has(row.tableId)) return [];
    const table = row.op === "add" ? undefined : tables.get(row.tableId);
    const gone = row.op !== "add" && !table;
    const changed = row.op !== "add" && !!table && table.updatedAt !== row.baseUpdatedAt;
    // `changed` implies a row that names a table.
    const unseen = changed && choices.accepted.get(table!.id) !== table!.updatedAt;
    const checked = !gone && !unseen && !choices.unchecked.has(index);
    return [{ index, row, table, checked, changed, gone }];
  });
}

/** Rows as sent: a re-checked changed row carries the version the manager saw. */
function rowsToSend(rows: readonly ReviewRow[]): FloorPlanProposalRow[] {
  return rows
    .filter((r) => r.checked)
    .map(({ row, table }) =>
      row.op === "add" || !table ? row : { ...row, baseUpdatedAt: table.updatedAt }
    );
}

/** The next choices after the manager checks or unchecks `targets`. */
function toggled(choices: Choices, targets: readonly ReviewRow[], checked: boolean): Choices {
  const unchecked = new Set(choices.unchecked);
  const accepted = new Map(choices.accepted);
  for (const { index, row, table } of targets) {
    if (!checked) {
      unchecked.add(index);
      continue;
    }
    unchecked.delete(index);
    if (row.op !== "add" && table) accepted.set(row.tableId, table.updatedAt);
  }
  return { ...choices, unchecked, accepted };
}

export interface AppliedProposal {
  readonly count: number;
  /** The first table the apply wrote, for focus; null when it only removed. */
  readonly tableId: string | null;
}

export interface UseProposalReviewParams {
  readonly floorPlanId: string | undefined;
  /** The saved tables, whose versions decide whether a row is out of date. */
  readonly serverTables: readonly Table[] | undefined;
  /** The tables as drawn (the editor draft), for the outlines. */
  readonly tables: readonly Table[];
  readonly onApplied: (applied: AppliedProposal) => void;
}

/**
 * The review of the open proposal for this plan: what the panel shows, what the
 * canvas outlines, and the all-or-nothing apply.
 */
export function useProposalReview({
  floorPlanId,
  serverTables,
  tables,
  onApplied,
}: UseProposalReviewParams): { panel: ProposalPanelModel | null; ghosts: TableGhost[] } {
  const { t } = useTranslation();
  const { proposal: open, clear } = useFloorPlanProposal();
  const apply = useApplyFloorPlanProposal();
  const applyingRef = useRef(false);
  const proposal = open && open.floorPlanId === floorPlanId ? open : null;
  const [stored, setChoices] = useState<Choices>(() => fresh(""));
  const proposalId = proposal?.proposalId ?? "";
  const choices = stored.proposalId === proposalId ? stored : fresh(proposalId);
  const saved = useMemo(
    () => new Map((serverTables ?? []).map((table) => [table.id, table])),
    [serverTables]
  );

  if (!proposal) return { panel: null, ghosts: [] };

  const update = (next: (current: Choices) => Choices) =>
    setChoices((previous) =>
      next(previous.proposalId === proposalId ? previous : fresh(proposalId))
    );
  const blocked = choices.blocked ?? proposal.blocked;
  const blockedIds = new Set(blocked.map((b) => b.tableId));
  const rows = reviewRows(proposal, saved, choices, blockedIds);
  const removed = new Set(proposal.rows.flatMap((r) => (r.op === "remove" ? [r.tableId] : [])));

  const run = async () => {
    if (applyingRef.current) return;
    applyingRef.current = true;
    const sent = rowsToSend(rows);
    update((c) => ({ ...c, error: null, staleNotice: false }));
    try {
      const result = await apply.mutateAsync({ floorPlanId: proposal.floorPlanId, rows: sent });
      clear();
      onApplied({ count: sent.length, tableId: result.applied[0]?.id ?? null });
    } catch (err) {
      const body = err instanceof ApiClientError ? err.problemDetails : undefined;
      const { code, blocked: held } = (body ?? {}) as {
        code?: string;
        blocked?: FloorPlanBlocked[];
      };
      if (code === "blocked" && held) update((c) => ({ ...c, blocked: held }));
      else if (code === "stale") update((c) => ({ ...c, staleNotice: true }));
      else update((c) => ({ ...c, error: describeApiError(err, t).detail }));
    } finally {
      applyingRef.current = false;
    }
  };

  return {
    ghosts: proposalGhosts(
      { ...proposal, blocked: [...blocked] },
      tables,
      new Set(rows.filter((r) => r.checked).map((r) => r.index)),
      choices.highlighted
    ),
    panel: {
      rows,
      blocked: blocked.map((b) => ({ ...b, removes: removed.has(b.tableId) })),
      applying: apply.isPending,
      error: choices.error,
      staleNotice: choices.staleNotice,
      onToggle: (index, checked) =>
        update((c) =>
          toggled(
            c,
            rows.filter((r) => r.index === index),
            checked
          )
        ),
      onToggleAll: (checked) =>
        update((c) =>
          toggled(
            c,
            rows.filter((r) => !r.gone),
            checked
          )
        ),
      onHighlight: (index) => update((c) => ({ ...c, highlighted: index })),
      onApply: () => void run(),
      onDiscard: clear,
    },
  };
}
