import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Table } from "@mbe/types";
import { useFloorPlanProposal } from "../../../hooks/useFloorPlanProposal.js";
import { FloorPlanProposalPanel } from "./FloorPlanProposalPanel.js";
import type { TableGhost } from "./proposal-ghosts.js";
import {
  useProposalReview,
  type AppliedProposal,
  type UseProposalReviewParams,
} from "./useProposalReview.js";
import styles from "./FloorPlanProposalPanel.module.css";

export interface EditorProposal {
  readonly ghosts: readonly TableGhost[];
  readonly panel: ReactNode;
  /** A polite live region; render it whether or not a proposal is open. */
  readonly announcement: ReactNode;
}

/**
 * The floor plan editor's side of a chat proposal. After an apply it says how
 * many changes landed and moves focus to the first applied table, once drawn.
 */
export function useEditorProposal(
  params: Omit<UseProposalReviewParams, "onApplied"> & { readonly tables: readonly Table[] }
): EditorProposal {
  const { t } = useTranslation();
  const { returnToChat } = useFloorPlanProposal();
  const [applied, setApplied] = useState<AppliedProposal | null>(null);
  const focused = useRef<AppliedProposal | null>(null);
  const { panel, ghosts } = useProposalReview({ ...params, onApplied: setApplied });
  const { tables } = params;

  useEffect(() => {
    if (!applied || focused.current === applied) return;
    const target = document.querySelector<HTMLElement>(
      applied.tableId
        ? `[data-table-id="${CSS.escape(applied.tableId)}"]`
        : "[data-floor-plan-canvas]"
    );
    if (!target) return;
    focused.current = applied;
    target.focus();
  }, [applied, tables]);

  return {
    ghosts,
    panel: panel && <FloorPlanProposalPanel {...panel} onEscape={returnToChat} />,
    announcement: (
      <div role="status" className={styles.srOnly}>
        {applied && !panel ? t("floorPlan.proposal.applied", { count: applied.count }) : ""}
      </div>
    ),
  };
}
