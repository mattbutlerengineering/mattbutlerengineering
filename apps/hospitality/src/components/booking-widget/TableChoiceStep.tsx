import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@mattbutlerengineering/rialto";
import type { PublicTableMapTable } from "@mbe/api-client";
import { TableMap } from "./TableMap";
import styles from "./TableChoiceStep.module.css";

export interface TableChoiceStepProps {
  tables: PublicTableMapTable[];
  partySize: number;
  /** Lost-race message shown above the list; null when there is none. */
  notice: string | null;
  /** A tapped table's id, or null for "Any table". */
  onChoose: (tableId: string | null) => void;
  /** Disables choices while the hold request is in flight. */
  busy?: boolean;
  /** Back to the time list; omitted = no back button. */
  onBack?: () => void;
}

const clamp = (index: number, length: number) => Math.min(Math.max(index, 0), length - 1);

/**
 * Optional "Choose your table" step: "Any table" is one tap away, and free tables that fit the
 * party are an ARIA APG roving-tabindex listbox (same pattern as TimeSlotListbox).
 */
export function TableChoiceStep({
  tables,
  partySize,
  notice,
  onChoose,
  busy,
  onBack,
}: TableChoiceStepProps) {
  const { t } = useTranslation();
  const fits = useCallback(
    (table: PublicTableMapTable) => table.available && table.capacity >= partySize,
    [partySize]
  );
  const choices = tables.filter(fits);
  const itemRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const pendingFocusRef = useRef(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    if (!pendingFocusRef.current) return;
    pendingFocusRef.current = false;
    itemRefs.current.get(activeIndex)?.focus();
  }, [activeIndex]);

  const move = useCallback((next: number) => {
    pendingFocusRef.current = true;
    setActiveIndex(next);
  }, []);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        move(clamp(activeIndex + 1, choices.length));
        return;
      case "ArrowUp":
        event.preventDefault();
        move(clamp(activeIndex - 1, choices.length));
        return;
      case "Home":
        event.preventDefault();
        move(0);
        return;
      case "End":
        event.preventDefault();
        move(choices.length - 1);
        return;
      case "Enter":
      case " ": {
        event.preventDefault();
        const choice = choices[activeIndex];
        if (choice) {
          setSelectedId(choice.id);
          onChoose(choice.id);
        }
        break;
      }
      default:
    }
  };

  return (
    <div className={styles.container}>
      <p className={styles.title}>{t("bookingWidget.tableChoice.title")}</p>
      {notice && (
        <p role="alert" className={styles.notice}>
          {notice}
        </p>
      )}
      <Button className={styles.anyTable} disabled={busy} onClick={() => onChoose(null)}>
        {t("bookingWidget.tableChoice.anyTable")}
      </Button>
      <TableMap tables={tables} fits={fits} onChoose={busy ? () => {} : onChoose} />
      {choices.length > 0 && (
        <div
          className={styles.list}
          role="listbox"
          aria-label={t("bookingWidget.tableChoice.listLabel")}
        >
          {choices.map((table, index) => (
            <Button
              key={table.id}
              ref={(el) => {
                if (el) itemRefs.current.set(index, el);
                else itemRefs.current.delete(index);
              }}
              role="option"
              aria-selected={selectedId === table.id}
              disabled={busy}
              tabIndex={activeIndex === index ? 0 : -1}
              className={[styles.option, selectedId === table.id ? styles.optionSelected : ""].join(
                " "
              )}
              onClick={() => {
                setActiveIndex(index);
                setSelectedId(table.id);
                onChoose(table.id);
              }}
              onKeyDown={handleKeyDown}
            >
              <span className={styles.name}>{table.name}</span>
              <span className={styles.meta}>
                {t("bookingWidget.tableChoice.seats", { count: table.capacity })}
                {table.features.length > 0 ? ` · ${table.features.join(", ")}` : ""}
              </span>
            </Button>
          ))}
        </div>
      )}
      {onBack && (
        <Button className={styles.back} onClick={onBack}>
          {t("bookingWidget.tableChoice.back")}
        </Button>
      )}
    </div>
  );
}
