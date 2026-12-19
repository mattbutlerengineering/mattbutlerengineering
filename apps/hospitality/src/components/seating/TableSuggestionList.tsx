import { useTranslation } from "react-i18next";
import { Button, Text } from "@mattbutlerengineering/rialto";
import type { Table } from "@mbe/types";
import type { TableSuggestion } from "@mbe/availability";
import { formatSuggestionReason } from "./suggestion-reason.js";
import styles from "./TableSuggestionList.module.css";

export interface TableSuggestionListProps {
  suggestions: readonly TableSuggestion[];
  tables: readonly Table[];
  /** Currently selected table id, when used beside a table picker (dialogs). */
  selectedTableId?: string;
  /** Optional heading override (e.g. "Suggested for Maya (4)"). */
  heading?: string;
  /** How to label a table (Host Stand uses tableNumber || name; dialogs use name). */
  formatTableLabel?: (table: Table) => string;
  onSelect: (table: Table) => void;
  disabled?: boolean;
}

function defaultTableLabel(table: Table): string {
  return table.name || table.tableNumber || table.id;
}

/**
 * Compact, host-overridable suggested-table strip (top pick + runner-up with one-line reasons).
 * Shared by Host Stand, Walk-in Dialog, and New Reservation Dialog (#12760).
 */
export function TableSuggestionList({
  suggestions,
  tables,
  selectedTableId,
  heading,
  formatTableLabel = defaultTableLabel,
  onSelect,
  disabled = false,
}: TableSuggestionListProps) {
  const { t } = useTranslation();

  if (suggestions.length === 0) return null;

  const tableById = new Map<string, Table>();
  for (const table of tables) tableById.set(table.id, table);

  const items = suggestions
    .map((suggestion) => {
      const table = tableById.get(suggestion.tableId);
      if (!table) return null;
      return {
        suggestion,
        table,
        label: formatTableLabel(table),
        reason: formatSuggestionReason(t, suggestion),
        rankLabel:
          suggestion.rank === 1 ? t("suggestedTable.topPick") : t("suggestedTable.runnerUp"),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  if (items.length === 0) return null;

  const label = heading ?? t("suggestedTable.heading");

  return (
    <div className={styles.strip} role="group" aria-label={label} data-testid="suggested-tables">
      <Text variant="caption" color="secondary">
        {label}
      </Text>
      <div className={styles.items} role="radiogroup" aria-label={label}>
        {items.map(({ table, label: tableName, reason, rankLabel }) => {
          const isSelected = selectedTableId !== undefined && selectedTableId === table.id;
          return (
            <Button
              key={table.id}
              type="button"
              role="radio"
              size="sm"
              variant={isSelected ? "primary" : "secondary"}
              disabled={disabled}
              aria-checked={isSelected}
              aria-label={t("suggestedTable.selectAria", {
                rank: rankLabel,
                table: tableName,
                reason,
              })}
              className={styles.option}
              onClick={() => onSelect(table)}
            >
              <Text as="span" className={styles.optionText}>
                <Text as="span" className={styles.rank}>
                  {rankLabel}:
                </Text>{" "}
                {tableName}{" "}
                <Text as="span" className={styles.reason}>
                  — {reason}
                </Text>
              </Text>
            </Button>
          );
        })}
      </div>
    </div>
  );
}
