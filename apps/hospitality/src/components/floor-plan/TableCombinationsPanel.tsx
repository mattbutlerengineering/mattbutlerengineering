import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Badge,
  Button,
  EmptyState,
  Heading,
  Input,
  Stack,
  Text,
} from "@mattbutlerengineering/rialto";
import { tableMaxCovers, type Table } from "@mbe/types";
import {
  useCreateTableCombination,
  useDeleteTableCombination,
  useTableCombinations,
  useUpdateTableCombination,
} from "../../hooks/useTableCombinations.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { ConfirmButton } from "../ConfirmButton.js";
import styles from "./TableCombinationsPanel.module.css";

export interface TableCombinationsPanelProps {
  venueId: string;
  tables: readonly Table[];
}

/** More guests than the largest table seats alone, up to what the tables seat together (#14588). */
function suggestedSeats(tables: readonly Table[]): { min: string; max: string } {
  if (tables.length < 2) return { min: "", max: "" };
  const seats = tables.map(tableMaxCovers);
  return {
    min: String(Math.max(...seats) + 1),
    max: String(seats.reduce((sum, n) => sum + n, 0)),
  };
}

export function TableCombinationsPanel({ venueId, tables }: TableCombinationsPanelProps) {
  const { t } = useTranslation();
  const combinationsQuery = useTableCombinations({ venueId });
  const combinations = combinationsQuery.data ?? [];
  const loadFailure =
    combinationsQuery.error && !combinationsQuery.data
      ? describeApiError(combinationsQuery.error, t)
      : null;
  const createMutation = useCreateTableCombination();
  const updateMutation = useUpdateTableCombination();
  const deleteMutation = useDeleteTableCombination();

  const [isAdding, setIsAdding] = useState(false);
  const [name, setName] = useState("");
  const [pickedIds, setPickedIds] = useState<string[]>([]);
  // A picked table can be deleted while the form is open: its button is gone, so its pick is too.
  const selectedIds = pickedIds.filter((id) => tables.some((table) => table.id === id));
  // null until typed: the suggestion follows the picked tables.
  const [typedMin, setTypedMin] = useState<string | null>(null);
  const [typedMax, setTypedMax] = useState<string | null>(null);
  const suggested = suggestedSeats(tables.filter((table) => selectedIds.includes(table.id)));
  const minSeats = typedMin ?? suggested.min;
  const maxSeats = typedMax ?? suggested.max;
  const [error, setError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const creatingRef = useRef(false);

  const [seededVenueId, setSeededVenueId] = useState(venueId);
  if (venueId !== seededVenueId) {
    setSeededVenueId(venueId);
    setIsAdding(false);
    setName("");
    setPickedIds([]);
    setTypedMin(null);
    setTypedMax(null);
    setError(null);
    setRowError(null);
  }

  const runRowAction = async (action: () => Promise<unknown>) => {
    setRowError(null);
    try {
      await action();
    } catch (err) {
      setRowError(describeApiError(err, t).detail);
    }
  };

  const tableLabelById = useMemo(
    () => new Map(tables.map((tbl) => [tbl.id, tbl.tableNumber || tbl.name])),
    [tables]
  );

  const toggleTable = (tableId: string) => {
    setPickedIds((prev) =>
      prev.includes(tableId) ? prev.filter((id) => id !== tableId) : [...prev, tableId]
    );
  };

  const handleCreate = async () => {
    if (creatingRef.current) return;
    const trimmed = name.trim();
    const min = Number(minSeats);
    const max = Number(maxSeats);
    if (!trimmed) {
      setError(t("floorPlan.combinations.nameRequired"));
      return;
    }
    if (selectedIds.length < 2) {
      setError(t("floorPlan.combinations.minTablesError"));
      return;
    }
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || min > max) {
      setError(t("floorPlan.combinations.seatRangeError"));
      return;
    }
    creatingRef.current = true;
    setError(null);
    try {
      await createMutation.mutateAsync({
        venueId,
        data: { name: trimmed, tableIds: selectedIds, minSeats: min, maxSeats: max },
      });
      setName("");
      setPickedIds([]);
      setTypedMin(null);
      setTypedMax(null);
      setIsAdding(false);
    } catch (err) {
      setError(describeApiError(err, t).detail);
    } finally {
      creatingRef.current = false;
    }
  };

  return (
    <section className={styles.panel} aria-labelledby="table-combinations-title">
      <Heading level={2} size={6} id="table-combinations-title">
        {t("floorPlan.combinations.title")}
      </Heading>

      {loadFailure ? (
        <ErrorRetryBanner
          title={t("floorPlan.combinations.loadError")}
          error={loadFailure.detail}
          details={loadFailure.raw}
          onRetry={() => void combinationsQuery.refetch()}
        />
      ) : combinationsQuery.isLoading ? null : combinations.length === 0 ? (
        <EmptyState
          illustration="floor-plans"
          size="sm"
          heading={t("floorPlan.combinations.empty")}
          description={t("floorPlan.combinations.title")}
        />
      ) : (
        <ul className={styles.list}>
          {combinations.map((combo) => (
            <li key={combo.id} className={styles.row}>
              <div className={styles.rowHeader}>
                <Text variant="body">{combo.name}</Text>
                <Badge variant={combo.isActive ? "success" : "neutral"}>
                  {t(
                    combo.isActive
                      ? "floorPlan.combinations.active"
                      : "floorPlan.combinations.inactive"
                  )}
                </Badge>
              </div>
              <Text variant="caption" color="secondary">
                {t("floorPlan.combinations.summary", {
                  tables: combo.tableIds
                    .map(
                      (id) => tableLabelById.get(id) ?? t("floorPlan.combinations.otherPlanTable")
                    )
                    .join(" + "),
                  min: combo.minSeats,
                  max: combo.maxSeats,
                })}
              </Text>
              <Stack direction="row" gap="xs">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={updateMutation.isPending}
                  onClick={() =>
                    void runRowAction(() =>
                      updateMutation.mutateAsync({
                        venueId,
                        combinationId: combo.id,
                        data: { isActive: !combo.isActive },
                      })
                    )
                  }
                >
                  {t(
                    combo.isActive
                      ? "floorPlan.combinations.disable"
                      : "floorPlan.combinations.enable"
                  )}
                </Button>
                <ConfirmButton
                  size="sm"
                  variant="ghost"
                  disabled={deleteMutation.isPending}
                  ask={{
                    title: t("floorPlan.combinations.deleteAsk.title", { name: combo.name }),
                    description: t("floorPlan.combinations.deleteAsk.description"),
                    confirmLabel: t("floorPlan.combinations.deleteAsk.confirm"),
                    keepLabel: t("floorPlan.combinations.deleteAsk.keep"),
                  }}
                  onConfirm={() =>
                    void runRowAction(() =>
                      deleteMutation.mutateAsync({ venueId, combinationId: combo.id })
                    )
                  }
                >
                  {t("floorPlan.combinations.delete")}
                </ConfirmButton>
              </Stack>
            </li>
          ))}
        </ul>
      )}

      {rowError && (
        <Text role="alert" className={styles.error}>
          {rowError}
        </Text>
      )}

      {isAdding ? (
        <Stack gap="sm">
          <Input
            label={t("floorPlan.combinations.nameLabel")}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <div
            className={styles.tablePicker}
            role="group"
            aria-label={t("floorPlan.combinations.tablesLabel")}
          >
            {tables.map((table) => {
              const pressed = selectedIds.includes(table.id);
              return (
                <Button
                  key={table.id}
                  size="sm"
                  variant={pressed ? "primary" : "secondary"}
                  aria-pressed={pressed}
                  className={styles.tableChip}
                  onClick={() => toggleTable(table.id)}
                >
                  {table.tableNumber || table.name}
                </Button>
              );
            })}
          </div>
          <div className={styles.seatRow}>
            <Input
              label={t("floorPlan.combinations.minSeats")}
              type="number"
              value={minSeats}
              onChange={(e) => setTypedMin(e.target.value)}
            />
            <Input
              label={t("floorPlan.combinations.maxSeats")}
              type="number"
              value={maxSeats}
              onChange={(e) => setTypedMax(e.target.value)}
            />
          </div>
          {error && (
            <Text role="alert" className={styles.error}>
              {error}
            </Text>
          )}
          <Stack direction="row" gap="xs">
            <Button
              variant="primary"
              disabled={createMutation.isPending || tables.length < 2}
              onClick={handleCreate}
            >
              {t("floorPlan.combinations.save")}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setIsAdding(false);
                setError(null);
              }}
            >
              {t("floorPlan.editor.cancel")}
            </Button>
          </Stack>
        </Stack>
      ) : (
        <Button variant="secondary" disabled={tables.length < 2} onClick={() => setIsAdding(true)}>
          {t("floorPlan.combinations.add")}
        </Button>
      )}
    </section>
  );
}
