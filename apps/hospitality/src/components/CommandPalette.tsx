import { useCallback, useMemo, useState, type ChangeEvent } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Button,
  CommandPalette as RialtoCommandPalette,
  Dialog,
  Stack,
  Text,
  useToast,
  type CommandItem,
  type CommandPaletteProps,
} from "@mattbutlerengineering/rialto";
import type { ListReservationsParams } from "@mbe/api-client";
import type { AvailabilityConfigV2, Reservation } from "@mbe/types";
import { useVenue } from "../contexts/VenueContext.js";
import { useApiClient } from "../hooks/useApiClient.js";
import { fetchRows } from "../hooks/fetch-all-pages.js";
import { computeStatsFromReservations } from "../hooks/useDashboardStatsQuery.js";
import { RESERVATIONS_QUERY_KEY } from "../hooks/useReservations.js";
import { useTableStatusUndo } from "../hooks/useTableStatusUndo.js";
import { TABLES_QUERY_KEY } from "../hooks/useTables.js";
import { currentServiceDate } from "../utils/current-service-date.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { formatInstant, resolveTimeZone } from "../utils/format.js";
import { searchText } from "../utils/search-text.js";
import { serviceMinuteOf } from "../utils/service-day.js";
import { closedTableIdsAt } from "../utils/tonight-blocks.js";
import { KpiStat } from "./KpiStat.js";
import styles from "./CommandPalette.module.css";

/** Maximum online pause duration accepted by the quick command (12 hours). */
const MAX_PAUSE_MINUTES = 720;
const MINUTES_IN_TWO_DAYS = 2880;
const TABLES_LIMIT = 100;
const ACTIVE_WAITLIST: ReadonlySet<string> = new Set(["waiting", "notified"]);

export type QuickCommand =
  | { readonly kind: "tonight" }
  | { readonly kind: "pauseOnline"; readonly minutes: number }
  | { readonly kind: "cleanTable"; readonly tableRef: string }
  | { readonly kind: "eightySixItem"; readonly itemRef: string };

/**
 * Deterministic Tier 0 parser for structured Cmd-K commands (#12945):
 * - `tonight`
 * - `pause online <mins>` (1..720)
 * - `clean <tableName>`
 * - `86 <item>`
 * Leading `/` is optional. Returns null for free text or invalid arguments.
 */
export function parseQuickCommand(rawQuery: string): QuickCommand | null {
  const trimmed = rawQuery.trim().replace(/^\/+/, "");
  if (!trimmed) return null;

  if (/^tonight$/i.test(trimmed)) return { kind: "tonight" };

  const pauseMatch = /^pause\s+online\s+(\d+)(?:\s*(?:m|min|mins|minutes))?$/i.exec(trimmed);
  if (pauseMatch) {
    const minutes = Number(pauseMatch[1]);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_PAUSE_MINUTES) return null;
    return { kind: "pauseOnline", minutes };
  }

  const cleanMatch = /^clean\s+(.+)$/i.exec(trimmed);
  if (cleanMatch) {
    const tableRef = cleanMatch[1]!.trim();
    return tableRef ? { kind: "cleanTable", tableRef } : null;
  }

  const eightySixMatch = /^86\s+(.+)$/i.exec(trimmed);
  if (eightySixMatch) {
    const itemRef = eightySixMatch[1]!.trim();
    return itemRef ? { kind: "eightySixItem", itemRef } : null;
  }

  return null;
}

function todayInZone(timeZone: string | undefined): string {
  return formatInstant(
    new Date(),
    { year: "numeric", month: "2-digit", day: "2-digit" },
    "en-CA",
    timeZone ?? "UTC"
  );
}

/** A `null` figure is one whose read failed: shown as unknown, never as 0. */
interface TonightSummaryState {
  readonly kind: "tonight";
  readonly covers: number | null;
  readonly bookings: number | null;
  readonly openTables: number | null;
  readonly waiting: number | null;
}

interface PauseConfirmState {
  readonly kind: "pauseConfirm";
  readonly minutes: number;
  readonly busy: boolean;
  readonly error?: string;
}

type ActiveCard = TonightSummaryState | PauseConfirmState | null;

function matchTable<T extends { id: string; name?: string | null; tableNumber?: string | null }>(
  tables: readonly T[],
  tableRef: string
): { readonly table: T } | { readonly error: "notFound" | "ambiguous" } {
  const ref = tableRef.trim();
  const predicates: ReadonlyArray<(t: T) => boolean> = [
    (t) => t.tableNumber === ref,
    (t) => t.name === ref,
    (t) => searchText(t.name ?? "") === searchText(ref),
    (t) => searchText(t.tableNumber ?? "") === searchText(ref),
  ];
  for (const predicate of predicates) {
    const matches = tables.filter(predicate);
    if (matches.length === 1) return { table: matches[0]! };
    if (matches.length > 1) return { error: "ambiguous" };
  }
  return { error: "notFound" };
}

/**
 * Hospitality CommandPalette (#12945): wraps Rialto's CommandPalette with
 * deterministic Tier 0 quick commands (`tonight`, `pause online <mins>`,
 * `clean <tableName>`, `86 <item>`) that execute locally via the venue API
 * without an LLM round-trip.
 */
export function CommandPalette({
  open,
  onOpenChange,
  items,
  groups = [],
  placeholder,
}: CommandPaletteProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const api = useApiClient();
  const { selectedVenue } = useVenue();
  const { toast } = useToast();
  const offerStatusUndo = useTableStatusUndo();

  const [query, setQuery] = useState("");
  const [activeCard, setActiveCard] = useState<ActiveCard>(null);

  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (!next) setQuery("");
      onOpenChange(next);
    },
    [onOpenChange]
  );

  const handleWrapperChange = useCallback((event: ChangeEvent<HTMLDivElement>) => {
    const target = event.target;
    if (target instanceof HTMLInputElement) {
      setQuery(target.value);
    }
  }, []);

  const runTonight = useCallback(async () => {
    if (!selectedVenue) {
      toast({ title: t("commandPalette.noVenue"), variant: "error" });
      return;
    }
    const timeZone = resolveTimeZone(selectedVenue.ianaTimezone) ?? "UTC";
    const now = new Date();
    let date = todayInZone(timeZone);
    let config: AvailabilityConfigV2 | null = null;
    try {
      ({ config } = await api.availability.getConfigV2(selectedVenue.id));
      date = currentServiceDate(config, timeZone, now);
    } catch (err) {
      // Fall back to venue-local calendar date if config cannot be fetched.
      console.warn("Venue config unavailable; using the calendar date", err);
    }
    const [reservationsRes, tablesRes, waitlistRes] = await Promise.allSettled([
      // Every page of the whole day: the briefing drops parties once they are completed.
      fetchRows<Reservation, ListReservationsParams>(
        { venueId: selectedVenue.id, date },
        (params) => api.reservations.list(params)
      ),
      api.tables.list({ venueId: selectedVenue.id, limit: TABLES_LIMIT, activeOnly: true }),
      api.waitlist.list(selectedVenue.id),
    ]);
    if (
      reservationsRes.status === "rejected" &&
      tablesRes.status === "rejected" &&
      waitlistRes.status === "rejected"
    ) {
      toast({ title: describeApiError(reservationsRes.reason, t).detail, variant: "error" });
      return;
    }
    const stats =
      reservationsRes.status === "fulfilled"
        ? computeStatsFromReservations(reservationsRes.value)
        : null;
    const tables = tablesRes.status === "fulfilled" ? tablesRes.value.data : null;
    const blocked =
      config && tables
        ? closedTableIdsAt(config, timeZone, tables, date, serviceMinuteOf(now, timeZone, date))
        : null;
    const waitlist = waitlistRes.status === "fulfilled" ? waitlistRes.value : null;
    setActiveCard({
      kind: "tonight",
      covers: stats?.expectedCovers ?? null,
      bookings: stats?.totalReservations ?? null,
      openTables:
        tables?.filter((tbl) => tbl.status === "AVAILABLE" && !blocked?.has(tbl.id)).length ?? null,
      waiting: waitlist?.filter((w) => ACTIVE_WAITLIST.has(w.status)).length ?? null,
    });
  }, [api, selectedVenue, t, toast]);

  const runCleanTable = useCallback(
    async (tableRef: string) => {
      if (!selectedVenue) {
        toast({ title: t("commandPalette.noVenue"), variant: "error" });
        return;
      }
      try {
        const result = await api.tables.list({
          venueId: selectedVenue.id,
          limit: TABLES_LIMIT,
          activeOnly: true,
        });
        const matched = matchTable(result.data, tableRef);
        if ("error" in matched) {
          toast({
            title:
              matched.error === "ambiguous"
                ? t("commandPalette.tableAmbiguous", { table: tableRef })
                : t("commandPalette.tableNotFound", { table: tableRef }),
            variant: "error",
          });
          return;
        }
        const tableLabel = matched.table.name ?? matched.table.tableNumber ?? tableRef;
        if (matched.table.status === "AVAILABLE") {
          toast({
            title: t("commandPalette.tableCleanedStatus", { table: tableLabel }),
            variant: "success",
          });
          return;
        }
        if (matched.table.status === "OCCUPIED") {
          toast({
            title: t("commandPalette.tableOccupied", { table: tableLabel }),
            variant: "error",
          });
          return;
        }
        if (matched.table.status === "DIRTY") {
          await api.tables.changeStatus(matched.table.id, "READY");
        }
        const change = await api.tables.changeStatus(matched.table.id, "AVAILABLE");
        void queryClient.invalidateQueries();
        const title = t("commandPalette.tableCleanedStatus", { table: tableLabel });
        if (!offerStatusUndo({ id: matched.table.id, name: tableLabel }, title, change)) {
          toast({ title, variant: "success" });
        }
      } catch (err) {
        // Another host moved the table on, or only the first of the two writes landed.
        void queryClient.invalidateQueries({ queryKey: [TABLES_QUERY_KEY] });
        void queryClient.invalidateQueries({ queryKey: [RESERVATIONS_QUERY_KEY] });
        toast({ title: describeApiError(err, t).detail, variant: "error" });
      }
    },
    [api, offerStatusUndo, queryClient, selectedVenue, t, toast]
  );

  const runEightySix = useCallback(
    async (itemRef: string) => {
      if (!selectedVenue) {
        toast({ title: t("commandPalette.noVenue"), variant: "error" });
        return;
      }
      try {
        const menus = await api.menus.list(selectedVenue.id);
        const details = await Promise.all(
          menus.map((menu) => api.menus.getById(selectedVenue.id, menu.id))
        );
        const items = details.flatMap((menu) =>
          menu.sections.flatMap((section) =>
            section.items.map((item) => ({
              menuId: menu.id,
              live: menu.status === "ACTIVE",
              sectionId: section.id,
              item,
            }))
          )
        );
        const named = (among: typeof items, fold: (text: string) => string) =>
          among.filter(({ item }) => fold(item.name.trim()) === fold(itemRef.trim()));
        // The name as typed comes first: "Rose" and "Rosé" can both be on the menu.
        const findIn = (among: typeof items) => {
          const exact = named(among, (text) => text.toLowerCase());
          return exact.length > 0 ? exact : named(among, searchText);
        };
        // Next season's draft must not go live with tonight's sold-out dish.
        const live = findIn(items.filter((entry) => entry.live));
        const matches = live.length > 0 ? live : findIn(items);
        if (matches.length === 0) {
          toast({ title: t("commandPalette.itemNotFound", { item: itemRef }), variant: "error" });
          return;
        }
        const shown = matches.filter(({ item }) => item.status !== "HIDDEN");
        const name = (shown[0] ?? matches[0]!).item.name;
        if (shown.length === 0) {
          toast({ title: t("commandPalette.itemHidden", { item: name }), variant: "error" });
          return;
        }
        // One per menu is the same dish on each; two on one menu are two dishes.
        if (new Set(shown.map(({ menuId }) => menuId)).size < shown.length) {
          toast({ title: t("commandPalette.itemAmbiguous", { item: itemRef }), variant: "error" });
          return;
        }
        for (const { menuId, sectionId, item } of shown) {
          await api.menus.updateItem(selectedVenue.id, menuId, sectionId, item.id, {
            status: "SOLD_OUT",
          });
        }
        void queryClient.invalidateQueries();
        toast({
          title:
            shown.length === 1
              ? t("commandPalette.item86Status", { item: name })
              : t("commandPalette.item86MenusStatus", { item: name, count: shown.length }),
          variant: "success",
        });
      } catch (err) {
        // A dish on two menus may have been marked on the first only.
        void queryClient.invalidateQueries();
        toast({ title: describeApiError(err, t).detail, variant: "error" });
      }
    },
    [api, queryClient, selectedVenue, t, toast]
  );

  const confirmPauseOnline = useCallback(async () => {
    if (!activeCard || activeCard.kind !== "pauseConfirm" || activeCard.busy) return;
    if (!selectedVenue) {
      setActiveCard({ ...activeCard, error: t("commandPalette.noVenue") });
      return;
    }
    const { minutes } = activeCard;
    setActiveCard({ kind: "pauseConfirm", minutes, busy: true });
    try {
      const state = await api.availability.getConfigV2(selectedVenue.id);
      const now = new Date();
      const timeZone = resolveTimeZone(selectedVenue.ianaTimezone) ?? "UTC";
      const serviceDate = currentServiceDate(state.config, timeZone, now);
      const from = Math.min(serviceMinuteOf(now, timeZone, serviceDate), MINUTES_IN_TWO_DAYS - 1);
      const to = Math.min(MINUTES_IN_TWO_DAYS, from + minutes);
      await api.availability.setTonight(selectedVenue.id, {
        expectedVersion: state.version,
        ruleId: crypto.randomUUID(),
        change: { type: "pause_online", from, to },
      });
      void queryClient.invalidateQueries();
      setActiveCard(null);
      toast({ title: t("commandPalette.pausedStatus", { minutes }), variant: "success" });
    } catch (err) {
      setActiveCard({
        kind: "pauseConfirm",
        minutes,
        busy: false,
        error: describeApiError(err, t).detail,
      });
    }
  }, [activeCard, api, queryClient, selectedVenue, t, toast]);

  const parsed = useMemo(() => parseQuickCommand(query), [query]);
  const quickGroup = t("commandPalette.quickGroup");

  const combinedItems = useMemo((): CommandItem[] => {
    if (!parsed) return items;
    const quickItem: CommandItem = (() => {
      switch (parsed.kind) {
        case "tonight":
          return {
            id: "quick-tonight",
            label: t("commandPalette.tonightLabel"),
            group: quickGroup,
            alwaysShow: true,
            onSelect: () => {
              void runTonight();
            },
          };
        case "pauseOnline":
          return {
            id: `quick-pause-online-${parsed.minutes}`,
            label: t("commandPalette.pauseOnlineLabel", { minutes: parsed.minutes }),
            group: quickGroup,
            alwaysShow: true,
            onSelect: () => {
              setActiveCard({ kind: "pauseConfirm", minutes: parsed.minutes, busy: false });
            },
          };
        case "cleanTable":
          return {
            id: `quick-clean-${parsed.tableRef}`,
            label: t("commandPalette.cleanTableLabel", { table: parsed.tableRef }),
            group: quickGroup,
            alwaysShow: true,
            onSelect: () => {
              void runCleanTable(parsed.tableRef);
            },
          };
        case "eightySixItem":
          return {
            id: `quick-86-${parsed.itemRef}`,
            label: t("commandPalette.eightySixLabel", { item: parsed.itemRef }),
            group: quickGroup,
            alwaysShow: true,
            onSelect: () => {
              void runEightySix(parsed.itemRef);
            },
          };
      }
    })();
    return [quickItem, ...items];
  }, [items, parsed, quickGroup, runCleanTable, runEightySix, runTonight, t]);

  const combinedGroups = useMemo(
    () => (parsed ? [quickGroup, ...groups] : groups),
    [groups, parsed, quickGroup]
  );

  return (
    <>
      <div onChange={handleWrapperChange}>
        <RialtoCommandPalette
          open={open}
          onOpenChange={handleOpenChange}
          items={combinedItems}
          groups={combinedGroups}
          placeholder={placeholder}
        />
      </div>

      {activeCard?.kind === "tonight" && (
        <Dialog
          open
          onClose={() => setActiveCard(null)}
          title={t("commandPalette.tonightTitle")}
          footer={
            <div className={styles.dialogActions}>
              <Button variant="secondary" onClick={() => setActiveCard(null)}>
                {t("commandPalette.close")}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setActiveCard(null);
                  navigate("/briefing");
                }}
              >
                {t("commandPalette.openBriefing")}
              </Button>
            </div>
          }
        >
          <div className={styles.statsGrid}>
            <div className={styles.statCell}>
              <KpiStat label={t("commandPalette.covers")} value={activeCard.covers} />
            </div>
            <div className={styles.statCell}>
              <KpiStat label={t("commandPalette.bookings")} value={activeCard.bookings} />
            </div>
            <div className={styles.statCell}>
              <KpiStat label={t("commandPalette.openTables")} value={activeCard.openTables} />
            </div>
            <div className={styles.statCell}>
              <KpiStat label={t("commandPalette.waiting")} value={activeCard.waiting} />
            </div>
          </div>
        </Dialog>
      )}

      {activeCard?.kind === "pauseConfirm" && (
        <Dialog
          open
          onClose={() => {
            if (!activeCard.busy) setActiveCard(null);
          }}
          title={t("commandPalette.pauseConfirmTitle")}
          footer={
            <div className={styles.dialogActions}>
              <Button
                variant="secondary"
                disabled={activeCard.busy}
                onClick={() => setActiveCard(null)}
              >
                {t("commandPalette.cancel")}
              </Button>
              <Button
                variant="primary"
                disabled={activeCard.busy}
                isLoading={activeCard.busy}
                onClick={() => void confirmPauseOnline()}
              >
                {t("commandPalette.confirm")}
              </Button>
            </div>
          }
        >
          <Stack gap="sm">
            {activeCard.error && (
              <Alert variant="error" title={t("commandPalette.pauseConfirmTitle")}>
                {activeCard.error}
              </Alert>
            )}
            <Text>{t("commandPalette.pauseConfirmBody", { minutes: activeCard.minutes })}</Text>
          </Stack>
        </Dialog>
      )}
    </>
  );
}
