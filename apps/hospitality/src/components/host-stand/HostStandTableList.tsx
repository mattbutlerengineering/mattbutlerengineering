import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, Text } from "@mattbutlerengineering/rialto";
import type { Table } from "@mbe/types";
import type { TableDisplayStatus } from "../floor-plan/table-status.js";
import {
  STATUS_LABEL_KEY,
  glyphKeyFor,
  statusFillToken,
} from "../floor-plan/table-status-glyph.js";
import styles from "./HostStandTableList.module.css";

interface HostStandTableListProps {
  readonly tables: readonly Table[];
  readonly statuses: ReadonlyMap<string, TableDisplayStatus>;
  readonly onSelect: (tableId: string) => void;
  /** Shown beside the list button. */
  readonly aside?: ReactNode;
}

const labelOf = (table: Table) => table.tableNumber || table.name;

/** The plan's tables as 44px buttons: a phone scales the plan down until a table is hard to tap. */
export function HostStandTableList({ tables, statuses, onSelect, aside }: HostStandTableListProps) {
  const { t } = useTranslation();
  const listId = useId();
  const [open, setOpen] = useState(true);
  const sorted = [...tables].sort((a, b) =>
    labelOf(a).localeCompare(labelOf(b), undefined, { numeric: true })
  );

  return (
    <div className={styles.container}>
      <div className={styles.controls}>
        <Button
          variant="secondary"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen(!open)}
        >
          {t("hostStand.tableList.toggle")}
        </Button>
        {aside}
      </div>
      <ul
        id={listId}
        className={styles.list}
        aria-label={t("hostStand.tableList.label")}
        hidden={!open}
      >
        {sorted.map((table) => {
          const key = glyphKeyFor(statuses.get(table.id), table.isActive);
          return (
            <li key={table.id}>
              <Button
                variant="secondary"
                className={styles.table}
                aria-label={
                  key
                    ? t("floorPlan.canvas.tableAriaWithStatus", {
                        label: labelOf(table),
                        status: t(STATUS_LABEL_KEY[key]),
                      })
                    : t("floorPlan.canvas.tableAria", { label: labelOf(table) })
                }
                onClick={() => onSelect(table.id)}
              >
                <Text as="span" className={styles.row}>
                  <Text as="span" className={styles.name}>
                    {labelOf(table)}
                  </Text>
                  {/* Keeps the words apart, so the visible text stays part of the button's name. */}{" "}
                  {key && (
                    <>
                      <Text
                        as="span"
                        className={styles.swatch}
                        style={{ background: statusFillToken(key) }}
                        aria-hidden="true"
                      />
                      <Text as="span" variant="caption" color="secondary">
                        {t(STATUS_LABEL_KEY[key])}
                      </Text>
                    </>
                  )}
                </Text>
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
