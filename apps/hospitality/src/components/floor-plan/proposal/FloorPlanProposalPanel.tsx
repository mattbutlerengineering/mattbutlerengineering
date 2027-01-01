import { useId, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Alert, Button, Checkbox, Heading, Text } from "@mattbutlerengineering/rialto";
import { ErrorRetryBanner } from "../../ErrorRetryBanner";
import { BlockedList } from "./BlockedList.js";
import type { ProposalPanelModel, ReviewRow } from "./useProposalReview.js";
import styles from "./FloorPlanProposalPanel.module.css";

const SHAPE_KEY = {
  rectangle: "floorPlan.proposal.shape.rectangle",
  square: "floorPlan.proposal.shape.square",
  circle: "floorPlan.proposal.shape.circle",
} as const;

/** The row's verb and table, and what about it changes. */
function describeRow(t: TFunction, { row, table, changed, gone }: ReviewRow) {
  const notes = [
    ...(gone ? [t("floorPlan.proposal.gone")] : []),
    ...(changed ? [t("floorPlan.proposal.changed")] : []),
  ];
  if (row.op === "add") {
    return {
      label: t("floorPlan.proposal.rowAdd", { name: row.name }),
      detail: [t("floorPlan.proposal.seats", { count: row.seats }), t(SHAPE_KEY[row.shape])],
    };
  }
  const name = table?.name ?? "";
  if (row.op === "remove") {
    return { label: t("floorPlan.proposal.rowRemove", { name }), detail: notes };
  }
  const detail = [
    ...(row.seats === undefined
      ? []
      : [t("floorPlan.proposal.seatsChange", { from: table?.capacity ?? "", to: row.seats })]),
    ...(row.name === undefined
      ? []
      : [t("floorPlan.proposal.nameChange", { from: name, to: row.name })]),
    ...(row.shape === undefined ? [] : [t(SHAPE_KEY[row.shape])]),
    ...notes,
  ];
  return { label: t("floorPlan.proposal.rowChange", { name }), detail };
}

function Rows({ rows, onToggle, onToggleAll, onHighlight }: ProposalPanelModel) {
  const { t } = useTranslation();
  if (rows.length === 0) return null;
  const usable = rows.filter((r) => !r.gone);
  const checked = usable.filter((r) => r.checked).length;
  return (
    <>
      <Checkbox
        className={styles.row}
        label={t("floorPlan.proposal.selectAll")}
        checked={checked > 0 && checked === usable.length}
        indeterminate={checked > 0 && checked < usable.length}
        onCheckedChange={onToggleAll}
      />
      <ul className={styles.rows}>
        {rows.map((row) => {
          const { label, detail } = describeRow(t, row);
          return (
            // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- highlight only; the checkbox inside is the control, and focus highlights too
            <li
              key={row.index}
              onFocus={() => onHighlight(row.index)}
              onClick={() => onHighlight(row.index)}
            >
              <Checkbox
                className={styles.row}
                label={label}
                description={detail.join(" · ") || undefined}
                checked={row.checked}
                disabled={row.gone}
                onCheckedChange={(next) => onToggle(row.index, next)}
              />
            </li>
          );
        })}
      </ul>
    </>
  );
}

export interface FloorPlanProposalPanelProps extends ProposalPanelModel {
  /** Escape goes back to the chat; the proposal stays. */
  readonly onEscape: () => void;
}

/**
 * The chat's proposed floor plan changes, reviewed beside the canvas (a bottom
 * sheet on a phone). Nothing is saved until Apply.
 */
export function FloorPlanProposalPanel(props: FloorPlanProposalPanelProps) {
  const { rows, blocked, applying, error, staleNotice, onApply, onDiscard, onEscape } = props;
  const { t } = useTranslation();
  const titleId = useId();
  const count = rows.filter((r) => r.checked).length;
  const refusal =
    blocked.length > 0
      ? t("floorPlan.proposal.blockedReason", { count: blocked.length })
      : count === 0
        ? t("floorPlan.proposal.nothingSelected")
        : null;
  const of = (op: string) => rows.filter((r) => r.row.op === op).length;

  const handleKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    onEscape();
  };

  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Escape from any control inside returns to the chat
    <section className={styles.panel} aria-labelledby={titleId} onKeyDown={handleKeyDown}>
      <Heading level={2} size={6} id={titleId}>
        {t("floorPlan.proposal.title")}
      </Heading>
      <Text variant="caption" color="secondary">
        {t("floorPlan.proposal.summary", {
          added: of("add"),
          removed: of("remove"),
          changed: of("update"),
        })}
      </Text>
      <Rows {...props} />
      <BlockedList blocked={blocked} />
      {staleNotice && (
        <Alert variant="warning" title={t("alertTitle.tablesChanged")}>
          {t("floorPlan.proposal.staleNotice")}
        </Alert>
      )}
      {error && (
        <ErrorRetryBanner title={t("floorPlan.proposal.failed")} error={error} onRetry={onApply} />
      )}
      <div className={styles.footer}>
        {refusal && <Text variant="caption">{refusal}</Text>}
        <Button
          variant="primary"
          className={styles.action}
          onClick={onApply}
          disabled={refusal !== null || applying}
          isLoading={applying}
          loadingText={t("floorPlan.proposal.applying")}
        >
          {t("floorPlan.proposal.apply", { count })}
        </Button>
        <Button variant="secondary" className={styles.action} onClick={onDiscard}>
          {t("floorPlan.proposal.discard")}
        </Button>
      </div>
    </section>
  );
}
