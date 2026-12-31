import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Text } from "@mattbutlerengineering/rialto";
import type { PublicTableMapTable } from "@mbe/api-client";
import { useVenueFormat, type VenueFormatSource } from "../../hooks/useVenueFormat.js";
import { TableMap } from "./TableMap";
import styles from "./TableChoiceStep.module.css";

export interface TableChoiceStepProps {
  tables: PublicTableMapTable[];
  /** Lost-race message shown above the list; null when there is none. */
  notice: string | null;
  /** A confirmed table's id, or null for "Any table". */
  onChoose: (tableId: string | null) => void;
  /** Disables choices while the hold request is in flight. */
  busy?: boolean;
  /**
   * The hold request's own failure (e.g. a non-409 error, or a 409 with no
   * fallback tables left) — distinct from `notice`, which is the lost-race
   * retry prompt. Null when there is none (#14891).
   */
  error?: string | null;
  /** Back to the time list; omitted = no back button. */
  onBack?: () => void;
  /** Venue currency/timezone source for formatting upgrade fees and minimum spends. */
  venue?: VenueFormatSource | null;
}

const clamp = (index: number, length: number) => {
  if (length <= 0) return 0;
  return Math.min(Math.max(index, 0), length - 1);
};

const hasUpgradeFee = (table: PublicTableMapTable) => (table.upgradeFeeCents ?? 0) > 0;
/** The server marks a table available only when it is free and takes this party. */
const canChoose = (table: PublicTableMapTable) => table.available;
const hasMinimumSpend = (table: PublicTableMapTable) => (table.minimumSpendCents ?? 0) > 0;

/** The largest party the table takes: its usual seats can be fewer than the guest's party. */
const mostSeats = (table: PublicTableMapTable) => table.maxCovers ?? table.capacity;

/**
 * Optional "Choose your table" step: "Any table" is explicitly free and one tap away, while
 * free tables that fit the party are previewed (seat tags, upgrade fee, minimum spend) before
 * locking a hold via "Confirm this table".
 */
export function TableChoiceStep({
  tables,
  notice,
  onChoose,
  busy,
  onBack,
  venue,
  error,
}: TableChoiceStepProps) {
  const { t } = useTranslation();
  const { formatMoney } = useVenueFormat(venue);
  const choices = useMemo(() => tables.filter(canChoose), [tables]);
  const anyTablePriced = choices.some((table) => hasUpgradeFee(table) || hasMinimumSpend(table));
  const itemRefsRef = useRef<Map<number, HTMLButtonElement>>(new Map());
  const pendingFocusRef = useRef(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const selectedTable = choices.find((table) => table.id === selectedId) ?? null;

  // Choices can shrink after a lost-race refresh. Keep the roving index inside
  // the current list so a Tab stop remains and Enter/Space cannot read past it.
  const boundedActiveIndex = clamp(activeIndex, choices.length);
  if (boundedActiveIndex !== activeIndex) {
    setActiveIndex(boundedActiveIndex);
  }

  useEffect(() => {
    if (!pendingFocusRef.current) return;
    pendingFocusRef.current = false;
    itemRefsRef.current.get(boundedActiveIndex)?.focus();
  }, [boundedActiveIndex]);

  const move = (next: number) => {
    if (next === boundedActiveIndex) return;
    pendingFocusRef.current = true;
    setActiveIndex(next);
  };

  const previewTable = (tableId: string) => {
    const idx = choices.findIndex((table) => table.id === tableId);
    if (idx >= 0) setActiveIndex(idx);
    setSelectedId(tableId);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        move(clamp(index + 1, choices.length));
        return;
      case "ArrowUp":
        event.preventDefault();
        move(clamp(index - 1, choices.length));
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
        const choice = choices[index];
        if (choice) {
          setActiveIndex(index);
          setSelectedId(choice.id);
        }
        break;
      }
      default:
    }
  };

  return (
    <div className={styles.container}>
      <Text as="p" className={styles.title}>
        {t("bookingWidget.tableChoice.title")}
      </Text>
      {notice && (
        <Text as="p" role="alert" className={styles.notice}>
          {notice}
        </Text>
      )}
      {error && (
        <Alert variant="error" title={t("alertTitle.tableHoldFailed")}>
          {error}
        </Alert>
      )}
      <Button className={styles.anyTable} disabled={busy} onClick={() => onChoose(null)}>
        <Text as="span">{t("bookingWidget.tableChoice.anyTable")}</Text>
        <Text as="span" className={styles.freeBadge}>
          {t("bookingWidget.tableChoice.free")}
        </Text>
      </Button>
      <TableMap
        tables={tables}
        fits={canChoose}
        selectedTableId={selectedTable?.id ?? null}
        onChoose={busy ? () => {} : previewTable}
      />
      {choices.length > 0 && (
        <div
          className={styles.list}
          role="listbox"
          aria-label={t("bookingWidget.tableChoice.listLabel")}
        >
          {choices.map((table, index) => {
            const upgrade = hasUpgradeFee(table);
            const minSpend = hasMinimumSpend(table);
            return (
              <Button
                key={table.id}
                ref={(el) => {
                  if (el) itemRefsRef.current.set(index, el);
                  else itemRefsRef.current.delete(index);
                }}
                role="option"
                aria-selected={selectedTable?.id === table.id}
                disabled={busy}
                tabIndex={boundedActiveIndex === index ? 0 : -1}
                className={[
                  styles.option,
                  selectedTable?.id === table.id ? styles.optionSelected : "",
                ].join(" ")}
                onFocus={() => setActiveIndex(index)}
                onClick={() => {
                  setActiveIndex(index);
                  setSelectedId(table.id);
                }}
                onKeyDown={(event) => handleKeyDown(event, index)}
              >
                <Text as="span" className={styles.optionBody}>
                  <Text as="span" className={styles.name}>
                    {table.name}
                  </Text>
                  <Text as="span" className={styles.meta}>
                    {t("bookingWidget.tableChoice.seats", { count: mostSeats(table) })}
                    {table.features.length > 0
                      ? ` · ${table.features
                          .map((feature) =>
                            t(`floorPlan.editor.feature.${feature}`, { defaultValue: feature })
                          )
                          .join(", ")}`
                      : ""}
                  </Text>
                  {(upgrade || minSpend || anyTablePriced) && (
                    <Text as="span" className={styles.badges}>
                      {upgrade && (
                        <Text as="span" className={styles.upgradeBadge}>
                          {t("bookingWidget.tableChoice.upgradeFeeBadge", {
                            amount: formatMoney(table.upgradeFeeCents!),
                          })}
                        </Text>
                      )}
                      {minSpend && (
                        <Text as="span" className={styles.minSpendBadge}>
                          {t("bookingWidget.tableChoice.minimumSpendBadge", {
                            amount: formatMoney(table.minimumSpendCents!),
                          })}
                        </Text>
                      )}
                      {!upgrade && !minSpend && (
                        <Text as="span" className={styles.freeBadge}>
                          {t("bookingWidget.tableChoice.free")}
                        </Text>
                      )}
                    </Text>
                  )}
                </Text>
              </Button>
            );
          })}
        </div>
      )}
      {selectedTable && (
        <div
          role="region"
          aria-label={t("bookingWidget.tableChoice.previewLabel")}
          data-testid="table-selection-preview"
          className={styles.preview}
        >
          <div className={styles.previewHeader}>
            <Text as="span" className={styles.previewName}>
              {selectedTable.name}
            </Text>
            <Text as="span" className={styles.meta}>
              {t("bookingWidget.tableChoice.seats", { count: mostSeats(selectedTable) })}
            </Text>
          </div>
          {selectedTable.features.length > 0 && (
            <div className={styles.featureTags}>
              {selectedTable.features.map((feature) => (
                <Text as="span" key={feature} className={styles.featureTag}>
                  {t(`floorPlan.editor.feature.${feature}`, { defaultValue: feature })}
                </Text>
              ))}
            </div>
          )}
          <div className={styles.previewPricing}>
            {hasUpgradeFee(selectedTable) && (
              <Text as="p" className={styles.previewPricingLine}>
                {t("bookingWidget.tableChoice.previewUpgradeFee", {
                  amount: formatMoney(selectedTable.upgradeFeeCents!),
                })}
              </Text>
            )}
            {hasMinimumSpend(selectedTable) && (
              <Text as="p" className={styles.previewPricingLine}>
                {t("bookingWidget.tableChoice.previewMinimumSpend", {
                  amount: formatMoney(selectedTable.minimumSpendCents!),
                })}
              </Text>
            )}
            {!hasUpgradeFee(selectedTable) && !hasMinimumSpend(selectedTable) && (
              <Text as="p" className={styles.meta}>
                {t("bookingWidget.tableChoice.previewNoFee")}
              </Text>
            )}
          </div>
          <Button
            variant="primary"
            className={styles.confirmButton}
            disabled={busy}
            onClick={() => onChoose(selectedTable.id)}
          >
            {t("bookingWidget.tableChoice.confirmTable")}
          </Button>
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
