import { useState, useEffect, useCallback, useMemo } from "react";
import { useParams, useNavigate, useBlocker, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  Badge,
  ConfirmDialog,
  Button,
  Heading,
  Skeleton,
  SkeletonGroup,
  Text,
  Toggle,
} from "@mattbutlerengineering/rialto";
import type { CreateTableRequest, FloorMaterial, FloorPlan, WallLayout } from "@mbe/types";
import { useRecordCrumb } from "../components/availability/record-crumb.js";
import { AddTableDialog, FloorPlanCanvas } from "../components/floor-plan";
import { TableDetailsForm } from "../components/floor-plan/TableDetailsForm.js";
import { WallsPanel } from "../components/floor-plan/WallsPanel.js";
import { TableCombinationsPanel } from "../components/floor-plan/TableCombinationsPanel.js";
import { useEditorProposal } from "../components/floor-plan/proposal/useEditorProposal.js";
import { SectionMaterialPicker } from "../components/floor-plan/SectionMaterialPicker.js";
import { PlanFloorMaterialPicker } from "../components/floor-plan/PlanFloorMaterialPicker.js";
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  GRID_SIZE,
  moveWallEndpoint,
  type Point,
  type WallEnd,
} from "../components/floor-plan/floor-plan-geometry.js";
import { RehearsalFloorPlan } from "../components/rehearsal/RehearsalFloorPlan.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner";
import { PageBody } from "../components/PageBody.js";
import { PageHeader } from "../components/PageHeader.js";
import {
  useFloorPlan,
  useActivateFloorPlan,
  useBulkUpdatePositions,
  useAddTable,
  useDeleteTable,
  useUpdateTable,
  useUpdateFloorPlanLayout,
  useFloorPlanSections,
  useUpdateFloorPlanSection,
} from "../hooks/useFloorPlans.js";
import { useVenueTeam } from "../hooks/useVenueTeam.js";
import { useFloorPlanDraft, type PositionUpdate } from "../hooks/useFloorPlanDraft.js";
import { REHEARSAL_PARAM } from "../utils/timeline-intent.js";
import { useTableStatuses } from "../hooks/useSSESync.js";
import { useNow } from "../hooks/useNow.js";
import { useReservations } from "../hooks/useReservations.js";
import { useStaffTonight } from "../hooks/useStaffTonight.js";
import { useTables } from "../hooks/useTables.js";
import { useVenueFormat } from "../hooks/useVenueFormat.js";
import { liveFloorStatuses } from "../utils/floor-statuses.js";
import { venueDate } from "../utils/service-day.js";
import { useTableGuestSignalBadges } from "../hooks/useTableGuestSignalBadges.js";
import { ChipBeside } from "../resource-identity/ChipBeside.js";
import { identityProps } from "../resource-identity/identity-props.js";
import { blocksPage, isNotFound } from "../lib/blocks-page.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { compareTableNames } from "../utils/table-order.js";
import styles from "./FloorPlanEditorPage.module.css";
import { availabilityPath } from "../components/availability/availability-address.js";

/** One change to the plan. It gets the plan as it is when it runs, so a retry never sends an old one. */
type PlanAction = (plan: FloorPlan) => Promise<unknown>;

interface ActionFailure {
  readonly detail: string;
  /** What Retry repeats. */
  readonly action: PlanAction;
}

function LiveFloorPlanEditorPage() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const { data: floorPlan, isLoading, error, refetch } = useFloorPlan(id);
  useRecordCrumb(blocksPage(error, floorPlan) ? null : (floorPlan?.name ?? null));
  const { statuses: feedStatuses, isStale } = useTableStatuses();

  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  // The details form reports its own unsaved edits; selecting another table
  // remounts the form (key={table.id}), so the flag resets with the selection.
  const [tableFormDirty, setTableFormDirty] = useState(false);
  const [actionFailure, setActionFailure] = useState<ActionFailure | null>(null);
  const [wallFailure, setWallFailure] = useState<string | null>(null);
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const activateMutation = useActivateFloorPlan();
  const bulkUpdateMutation = useBulkUpdatePositions();
  const addTableMutation = useAddTable();
  const deleteTableMutation = useDeleteTable();
  const updateTableMutation = useUpdateTable();
  const layoutMutation = useUpdateFloorPlanLayout();

  // Walls are edited as a whole-array draft over the server's copy; null = untouched.
  const [wallsDraft, setWallsDraft] = useState<WallLayout[] | null>(null);
  const [selectedWallId, setSelectedWallId] = useState<string | null>(null);

  const serverWalls = floorPlan?.layoutJson.walls;
  // The plan's own canvas. Room templates (#7256) create plans up to 2000x1200,
  // so neither the wall-coordinate inputs nor an endpoint drag may clamp
  // against the 800x600 default — doing so silently shortens any wall that
  // reaches past it, and the autosave below persists the result.
  const planWidth = floorPlan?.layoutJson.width || CANVAS_WIDTH;
  const planHeight = floorPlan?.layoutJson.height || CANVAS_HEIGHT;
  const walls = wallsDraft ?? serverWalls ?? [];
  const wallsDirty =
    wallsDraft !== null && JSON.stringify(wallsDraft) !== JSON.stringify(serverWalls ?? []);

  // Section rows carry the name/colour; the layout carries each zone's rectangle.
  const { data: sectionRows } = useFloorPlanSections({
    venueId: floorPlan?.venueId,
    floorPlanId: floorPlan?.id,
  });
  const sectionZones = useMemo(() => {
    const rows = new Map((sectionRows ?? []).map((row) => [row.id, row]));
    return (floorPlan?.layoutJson.sections ?? []).flatMap((rect) => {
      const row = rows.get(rect.id);
      if (!row) return [];
      return [
        { ...rect, name: row.name, color: row.color, floorMaterial: row.floorMaterial ?? null },
      ];
    });
  }, [floorPlan?.layoutJson.sections, sectionRows]);

  const sectionMutation = useUpdateFloorPlanSection();
  const venueId = floorPlan?.venueId;
  // Table colours, worked out as on the Host Stand: the tables themselves and tonight's bookings.
  const now = useNow();
  const { timeZone } = useVenueFormat();
  const { serviceDate } = useStaffTonight(venueId);
  const venueTables = useTables({ venueId, enabled: !!venueId });
  const reservations = useReservations({
    venueId: venueId ?? "",
    date: serviceDate ?? venueDate(now, timeZone),
    enabled: !!venueId,
  });
  // The Section field on the table form is a Manager's. The role is never guessed: until it has
  // loaded (or when the read fails) the viewer is treated as a Host and the field stays hidden.
  const team = useVenueTeam({ venueId: venueId ?? null });
  const isManager = team.data?.viewerRole === "manager";
  // Everything but saving moved tables and walls, which Retry sends through handleSave.
  const runAction = useCallback(
    async (action: PlanAction) => {
      if (!floorPlan) return;
      setActionFailure(null);
      try {
        await action(floorPlan);
      } catch (err) {
        setActionFailure({ detail: describeApiError(err, t).detail, action });
      }
    },
    [floorPlan, t]
  );
  const handleMaterialChange = useCallback(
    async (sectionId: string, floorMaterial: FloorMaterial | null) => {
      if (!venueId) return;
      await runAction(() =>
        sectionMutation.mutateAsync({ venueId, sectionId, data: { floorMaterial } })
      );
    },
    [venueId, sectionMutation, runAction]
  );

  const handleGuestSelectableChange = useCallback(
    async (sectionId: string, guestSelectable: boolean) => {
      if (!venueId) return;
      await runAction(() =>
        sectionMutation.mutateAsync({ venueId, sectionId, data: { guestSelectable } })
      );
    },
    [venueId, sectionMutation, runAction]
  );

  // The plan floor saves on pick, like a section's. Spreading the whole saved layout keeps
  // every other key (walls, sections, grid) the write would otherwise replace.
  const handlePlanFloorChange = useCallback(
    async (floorMaterial: FloorMaterial | null) => {
      await runAction((plan) =>
        layoutMutation.mutateAsync({
          floorPlanId: plan.id,
          layoutJson: { ...plan.layoutJson, floorMaterial },
        })
      );
    },
    [layoutMutation, runAction]
  );

  const floorPlanId = floorPlan?.id;
  const persist = useCallback(
    async (positions: PositionUpdate[]) => {
      if (!floorPlanId) throw new Error(t("floorPlan.editor.notLoaded"));
      try {
        await bulkUpdateMutation.mutateAsync({ floorPlanId, positions });
      } catch (err) {
        // Someone deleted one of these tables, and one missing table refuses the whole save. Read
        // the plan again so its move is dropped and a retry sends the rest (#14884).
        if (isNotFound(err)) refetch();
        throw err;
      }
    },
    [bulkUpdateMutation, floorPlanId, refetch, t]
  );

  const {
    tables,
    move: handleTableMove,
    save: saveDraft,
    addTable,
    removeTable,
    dirty: tablesDirty,
    hasUnsentEdits,
    isSaving,
    saveFailure,
  } = useFloorPlanDraft({ serverTables: floorPlan?.tables, persist });
  const tableStatuses = useMemo(() => {
    // The plan's tables are not re-read when one is seated or cleared; the venue's tables are.
    const live = new Map((venueTables.data ?? []).map((table) => [table.id, table]));
    return liveFloorStatuses(
      tables.map((table) => live.get(table.id) ?? table),
      reservations.data,
      now,
      feedStatuses
    );
  }, [tables, venueTables.data, reservations.data, now, feedStatuses]);
  const chatProposal = useEditorProposal({
    floorPlanId: floorPlan?.id,
    serverTables: floorPlan?.tables,
    tables,
  });
  const guestSignalBadges = useTableGuestSignalBadges(floorPlan?.venueId);
  const draftSaveError = saveFailure ? describeApiError(saveFailure.error, t).detail : null;
  // The walls stay unsaved whatever else is done, so their failure outlasts another action's.
  const saveError =
    draftSaveError ?? actionFailure?.detail ?? (wallsDirty ? wallFailure : null) ?? null;
  const hasChanges = tablesDirty || wallsDirty;

  // A new save attempt supersedes any stale set-active/delete error.
  const handleSave = useCallback(async () => {
    setActionFailure(null);
    setWallFailure(null);
    await saveDraft();
    if (wallsDirty && floorPlan && wallsDraft) {
      try {
        await layoutMutation.mutateAsync({
          floorPlanId: floorPlan.id,
          layoutJson: { ...floorPlan.layoutJson, walls: wallsDraft },
        });
        // Saved walls are the server's again: a draft kept here would undo a colleague's later
        // change (#14886). One edited while the save was on its way stays.
        setWallsDraft((current) => (current === wallsDraft ? null : current));
      } catch (err) {
        setWallFailure(describeApiError(err, t).detail);
      }
    }
  }, [saveDraft, wallsDirty, floorPlan, wallsDraft, layoutMutation, t]);

  const retryFailed = () =>
    !draftSaveError && actionFailure ? runAction(actionFailure.action) : handleSave();

  // Warn on browser tab close / refresh when unsaved changes exist
  useEffect(() => {
    if (!hasChanges && !tableFormDirty) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasChanges, tableFormDirty]);

  // Block SPA navigation when unsaved changes exist
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      (hasChanges || tableFormDirty) && currentLocation.pathname !== nextLocation.pathname
  );

  const isLayoutSaving = isSaving || layoutMutation.isPending;
  // An edit put back by hand is no draft, or a colleague's later walls would look like an unsaved
  // change here (#14886). While a save is on its way the server is about to hold other walls.
  const toWallsDraft = useCallback(
    (next: WallLayout[]) =>
      !isLayoutSaving && JSON.stringify(next) === JSON.stringify(serverWalls ?? []) ? null : next,
    [isLayoutSaving, serverWalls]
  );
  const handleWallsChange = (next: WallLayout[]) => setWallsDraft(toWallsDraft(next));

  // Stable identity (functional update over the draft-or-server walls) so WallShape's memo holds.
  const handleWallEndpointMove = useCallback(
    (wallId: string, end: WallEnd, p: Point) =>
      setWallsDraft((prev) =>
        toWallsDraft(
          (prev ?? serverWalls ?? []).map((w) =>
            w.id === wallId
              ? moveWallEndpoint(w, end, p, GRID_SIZE, { width: planWidth, height: planHeight })
              : w
          )
        )
      ),
    [serverWalls, planWidth, planHeight, toWallsDraft]
  );

  const requestDeleteTable = useCallback((tableId: string) => {
    setPendingDeleteId(tableId);
  }, []);

  const confirmDeleteTable = useCallback(async () => {
    const tableId = pendingDeleteId;
    if (!tableId) return;
    setPendingDeleteId(null);

    await runAction(async () => {
      await deleteTableMutation.mutateAsync(tableId);
      removeTable(tableId);
      setSelectedTableId((prev) => (prev === tableId ? null : prev));
    });
  }, [pendingDeleteId, deleteTableMutation, removeTable, runAction]);

  // Auto-save with 1s debounce after changes.
  // Skip when the draft save failed — user must retry manually to avoid an infinite retry loop.
  // Set-active/delete errors are not save failures and must not gate autosave.
  useEffect(() => {
    if (!hasUnsentEdits || draftSaveError) return;
    const timer = setTimeout(() => {
      handleSave();
    }, 1000);
    return () => clearTimeout(timer);
  }, [hasUnsentEdits, handleSave, draftSaveError]);

  // Window-level shortcuts: save and deselect only. Table nudge/delete are owned
  // by FloorPlanCanvas (focus-scoped), so open dialogs never trigger them.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable) {
        return;
      }

      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleSave();
        return;
      }

      if (e.key === "Escape") {
        setSelectedTableId(null);
      }
    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [handleSave]);

  const handleActivate = () => runAction((plan) => activateMutation.mutateAsync(plan.id));

  const handleAddTable = async (data: CreateTableRequest) => {
    const newTable = await addTableMutation.mutateAsync(data);
    addTable(newTable);
    setShowAddDialog(false);
  };

  const listedTables = useMemo(
    () =>
      [...tables].sort((a, b) =>
        compareTableNames(a.tableNumber || a.name, b.tableNumber || b.name)
      ),
    [tables]
  );
  const selectedTable = tables.find((t) => t.id === selectedTableId);
  // displayError only covers query-load failures. Save/mutation errors use saveError
  // and are shown inline so the floor plan editor remains accessible.
  const loadError = isNotFound(error)
    ? t("floorPlan.editor.notFound")
    : describeApiError(error, t).detail;
  const displayError = error ? loadError : null;

  if (isLoading) {
    return (
      <div
        className={styles.loadingWrapper}
        aria-busy="true"
        aria-label={t("floorPlan.editor.loading")}
        role="status"
      >
        <SkeletonGroup>
          <Skeleton variant="rect" width="100%" height="100%" />
        </SkeletonGroup>
      </div>
    );
  }

  if (blocksPage(error, floorPlan) || !floorPlan) {
    return (
      <div className={styles.errorContainer}>
        <ErrorRetryBanner
          error={displayError ?? t("floorPlan.editor.notFound")}
          onRetry={refetch}
        />
        <Button
          onClick={() => navigate(availabilityPath({ view: "floorPlans" }))}
          className={styles.backLink}
        >
          {t("floorPlan.editor.backToList")}
        </Button>
      </div>
    );
  }

  return (
    <div className={styles.root}>
      <PageHeader
        title={floorPlan.name}
        description={
          floorPlan.isActive ? (
            <Badge variant="success" size="sm">
              {t("floorPlan.editor.active")}
            </Badge>
          ) : undefined
        }
        aside={
          <div className={styles.headerActions}>
            {!floorPlan.isActive && (
              <Button variant="secondary" onClick={handleActivate}>
                {t("floorPlan.editor.setActive")}
              </Button>
            )}
            <Button variant="secondary" onClick={() => setShowAddDialog(true)}>
              {t("floorPlan.editor.addTable")}
            </Button>
            <Button
              variant="primary"
              onClick={handleSave}
              disabled={!hasChanges || isSaving || layoutMutation.isPending}
            >
              {isSaving
                ? t("floorPlan.editor.saving")
                : hasChanges
                  ? t("floorPlan.editor.saveChanges")
                  : t("floorPlan.editor.saved")}
            </Button>
          </div>
        }
      />

      {/* Inline save/mutation error — shown without replacing the editor */}
      {displayError && <ErrorRetryBanner error={displayError} onRetry={refetch} />}
      {saveError && <ErrorRetryBanner error={saveError} onRetry={retryFailed} />}
      {chatProposal.announcement}

      {/* Add Table dialog */}
      {showAddDialog && (
        <AddTableDialog
          venueId={floorPlan.venueId}
          floorPlanId={floorPlan.id}
          canvas={{ width: planWidth, height: planHeight }}
          existingTables={tables.flatMap((t) => {
            const m = t.shapeMetadata;
            return m ? [{ x: m.x, y: m.y, width: m.width, height: m.height }] : [];
          })}
          onSubmit={handleAddTable}
          onClose={() => setShowAddDialog(false)}
        />
      )}

      <PageBody layout="fill">
        <div className={styles.content}>
          {/* Canvas */}
          <div className={styles.canvasArea}>
            <FloorPlanCanvas
              floorPlan={floorPlan}
              tables={tables}
              onTableMove={handleTableMove}
              onTableSelect={(id) => {
                setSelectedTableId(id);
                setTableFormDirty(false);
              }}
              selectedTableId={selectedTableId}
              onDeleteRequest={requestDeleteTable}
              sections={sectionZones}
              walls={walls}
              selectedWallId={selectedWallId}
              onWallSelect={setSelectedWallId}
              onWallEndpointMove={handleWallEndpointMove}
              tableStatuses={tableStatuses}
              guestSignalBadges={guestSignalBadges}
              isStale={isStale}
              ghosts={chatProposal.ghosts}
            />
          </div>

          {/* Sidebar - Table details */}
          <div className={styles.sidebar}>
            {chatProposal.panel}
            <div className={styles.sidebarBlock}>
              <Heading level={2} size={6}>
                {t("floorPlan.editor.detailsTitle")}
              </Heading>
              {selectedTable ? (
                <TableDetailsForm
                  key={selectedTable.id}
                  table={selectedTable}
                  sections={isManager ? sectionRows : undefined}
                  onSave={async (tableId, changes) => {
                    await updateTableMutation.mutateAsync({ tableId, changes });
                    setTableFormDirty(false);
                  }}
                  onDelete={requestDeleteTable}
                  onDirtyChange={setTableFormDirty}
                />
              ) : (
                <div className={styles.noSelection}>{t("floorPlan.editor.noSelection")}</div>
              )}
            </div>

            <div className={styles.sidebarBlock}>
              <Text className={styles.detailLabel}>{t("floorPlan.planFloor.label")}</Text>
              <PlanFloorMaterialPicker
                value={floorPlan.layoutJson.floorMaterial}
                disabled={layoutMutation.isPending}
                onChange={handlePlanFloorChange}
              />
            </div>

            {sectionRows && sectionRows.length > 0 && (
              <section className={styles.sidebarBlock} aria-labelledby="floor-plan-sections-title">
                <Heading level={2} size={6} id="floor-plan-sections-title">
                  {t("floorPlan.sections.title")}
                </Heading>
                {/* Safari drops list semantics under `list-style: none` without the explicit role. */}
                {/* eslint-disable-next-line jsx-a11y/no-redundant-roles */}
                <ul className={styles.sectionList} role="list">
                  {sectionRows.map((row) => (
                    <li key={row.id} className={styles.sectionRow} {...identityProps("section")}>
                      <ChipBeside resource="section">
                        <Text className={styles.detailLabel}>{row.name}</Text>
                      </ChipBeside>
                      <Text className={styles.detailValue}>
                        {t("floorPlan.sections.tableCount", {
                          count: tables.filter((table) => table.sectionId === row.id).length,
                        })}
                      </Text>
                      <SectionMaterialPicker
                        section={row}
                        disabled={sectionMutation.isPending}
                        onChange={(material) => handleMaterialChange(row.id, material)}
                      />
                      <Toggle
                        label={t("floorPlan.sections.guestSelectable")}
                        aria-label={t("floorPlan.sections.guestSelectableFor", { name: row.name })}
                        checked={row.guestSelectable ?? false}
                        disabled={sectionMutation.isPending}
                        onCheckedChange={(checked) =>
                          void handleGuestSelectableChange(row.id, checked)
                        }
                      />
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <WallsPanel
              walls={walls}
              selectedId={selectedWallId}
              onChange={handleWallsChange}
              onSelect={setSelectedWallId}
              planWidth={planWidth}
              planHeight={planHeight}
            />

            {venueId && <TableCombinationsPanel venueId={venueId} tables={listedTables} />}

            {/* Table list */}
            <div className={styles.sidebarBlock}>
              <Heading level={2} size={6}>
                {t("floorPlan.editor.allTables", { n: tables.length })}
              </Heading>
              <div className={styles.tableListStack} data-testid="floor-plan-table-list">
                {listedTables.map((table) => (
                  <Button
                    key={table.id}
                    onClick={() => setSelectedTableId(table.id)}
                    className={`${styles.tableListButton} ${
                      table.id === selectedTableId ? styles.tableListButtonSelected : ""
                    }`}
                  >
                    {table.tableNumber || table.name}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </PageBody>

      {/* Unsaved changes navigation warning */}
      {blocker.state === "blocked" && (
        <ConfirmDialog
          open
          title={t("floorPlan.editor.unsavedTitle")}
          description={t("floorPlan.editor.unsavedDescription")}
          confirmLabel={t("floorPlan.editor.leave")}
          cancelLabel={t("floorPlan.editor.stay")}
          variant="destructive"
          onConfirm={() => blocker.proceed()}
          onCancel={() => blocker.reset()}
        />
      )}

      {/* Delete table confirmation */}
      {pendingDeleteId && (
        <ConfirmDialog
          open
          title={t("floorPlan.editor.deleteTitle")}
          description={t("floorPlan.editor.deleteDescription")}
          confirmLabel={t("floorPlan.editor.delete")}
          cancelLabel={t("floorPlan.editor.cancel")}
          variant="destructive"
          onConfirm={confirmDeleteTable}
          onCancel={() => setPendingDeleteId(null)}
        />
      )}
    </div>
  );
}

/**
 * Rehearsal mode (`?rehearsal=true`, Dress Rehearsal): the plan is read, then a client-side
 * simulated service drives its table statuses. None of the editor's mutation hooks mount, so
 * nothing here can write to the API.
 */
function RehearsalFloorPlanPage() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const { data: floorPlan, isLoading, error, refetch } = useFloorPlan(id);
  useRecordCrumb(blocksPage(error, floorPlan) ? null : (floorPlan?.name ?? null));

  if (isLoading) {
    return (
      <div
        className={styles.loadingWrapper}
        aria-busy="true"
        aria-label={t("floorPlan.editor.loading")}
        role="status"
      >
        <SkeletonGroup>
          <Skeleton variant="rect" width="100%" height="100%" />
        </SkeletonGroup>
      </div>
    );
  }
  if (error || !floorPlan) {
    return (
      <div className={styles.errorContainer}>
        <ErrorRetryBanner
          error={
            error && !isNotFound(error)
              ? describeApiError(error, t).detail
              : t("floorPlan.editor.notFound")
          }
          onRetry={refetch}
        />
      </div>
    );
  }
  return (
    <div className={styles.root}>
      <PageHeader title={floorPlan.name} />
      <PageBody layout="fill">
        <div className={styles.content}>
          <div className={styles.canvasArea}>
            <RehearsalFloorPlan floorPlan={floorPlan} />
          </div>
        </div>
      </PageBody>
    </div>
  );
}

export function FloorPlanEditorPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  return searchParams.get(REHEARSAL_PARAM) === "true" ? (
    <RehearsalFloorPlanPage />
  ) : (
    // Keyed: one plan's unsaved or saved wall draft must never carry over to another.
    <LiveFloorPlanEditorPage key={id} />
  );
}
