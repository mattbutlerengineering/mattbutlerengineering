import { useState, useCallback, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Skeleton,
  SkeletonGroup,
  VisuallyHidden,
  Text,
} from "@mattbutlerengineering/rialto";
import type { FloorPlan } from "@mbe/types";
import { useVenue } from "../contexts/VenueContext.js";
import { PageBody } from "../components/PageBody";
import { PageHeader } from "../components/PageHeader";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner";
import { describeApiError } from "../lib/describe-api-error.js";
import {
  NewFloorPlanDialog,
  createFloorPlanFromTemplate,
  type NewFloorPlanRequest,
} from "../components/floor-plan";
import { useFloorPlans, useCloneFloorPlan, useDeleteFloorPlan } from "../hooks/useFloorPlans.js";
import { TABLES_QUERY_KEY } from "../hooks/useTables.js";
import { useApiClient } from "../hooks/useApiClient.js";
import { useFocusAfter } from "../hooks/useFocusAfter.js";
import { useVenueFormat } from "../hooks/useVenueFormat.js";
import { ChipBeside } from "../resource-identity/ChipBeside.js";
import { identityProps } from "../resource-identity/identity-props.js";
import edge from "../resource-identity/identity-edge.module.css";
import styles from "./FloorPlansPage.module.css";
import { availabilityPath } from "../components/availability/availability-address.js";

/* ── Loading skeleton ───────────────────────── */

function FloorPlansLoadingSkeleton() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t("floorPlan.list.title")} description={t("floorPlan.list.description")} />
      <PageBody>
        <SkeletonGroup>
          <div className={styles.cardGrid}>
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} variant="card" width="100%" height={220} />
            ))}
          </div>
        </SkeletonGroup>
      </PageBody>
    </>
  );
}

/* ── Clone / delete failure ──────────────────── */

interface ActionFailure {
  title: string;
  detail: string;
  raw?: string;
}

function actionFailureFrom(err: unknown, title: string): ActionFailure {
  const description = describeApiError(err);
  return { title, detail: description.detail, raw: description.raw };
}

function cloneFailureFrom(err: unknown, t: TFunction): ActionFailure {
  return actionFailureFrom(err, t("floorPlan.list.cloneFailed"));
}

/* ── Main component ─────────────────────────── */

export function FloorPlansPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { selectedVenueId, selectedVenue } = useVenue();
  const fmt = useVenueFormat({
    ianaTimezone: selectedVenue?.ianaTimezone ?? "UTC",
    currencyCode: selectedVenue?.currencyCode ?? "USD",
  });
  const api = useApiClient();
  const queryClient = useQueryClient();
  const [showNewDialog, setShowNewDialog] = useState(false);
  // ⌘K "New floor plan" lands here as `?new=true`; closing the form strips it, so Back or a
  // reload does not open it again.
  const [searchParams, setSearchParams] = useSearchParams();
  const openedFromLink = searchParams.get("new") === "true";
  const newButtonRef = useRef<HTMLButtonElement>(null);
  const { focusAfter } = useFocusAfter();
  const [liveMessage, setLiveMessage] = useState("");
  const [actionFailure, setActionFailure] = useState<ActionFailure | null>(null);
  const [pendingDelete, setPendingDelete] = useState<FloorPlan | null>(null);

  const {
    data: floorPlans = [],
    isLoading,
    error,
    refetch,
  } = useFloorPlans({ venueId: selectedVenueId });
  const loadFailure = error ? describeApiError(error) : null;

  const cloneMutation = useCloneFloorPlan();
  const deleteMutation = useDeleteFloorPlan();
  const cloningRef = useRef(false);

  // Blank creates the plan and stops; a template goes on to add its sections
  // and tables — all through the ordinary floor-plan, section and table routes.
  const handleCreate = useCallback(
    async (request: NewFloorPlanRequest) => {
      try {
        return await createFloorPlanFromTemplate(api, request);
      } finally {
        // Also after a failure: a template that stopped partway has already made the plan.
        void refetch();
        void queryClient.invalidateQueries({ queryKey: [TABLES_QUERY_KEY] });
      }
    },
    [api, refetch, queryClient]
  );

  const handleClone = useCallback(
    async (id: string) => {
      if (cloningRef.current) return;
      cloningRef.current = true;
      setActionFailure(null);
      try {
        const cloned = await cloneMutation.mutateAsync(id);
        setLiveMessage(t("floorPlan.list.cloned", { name: cloned.name }));
        navigate(availabilityPath({ view: "floorPlans", floorPlanId: cloned.id }));
      } catch (err) {
        setActionFailure(cloneFailureFrom(err, t));
      } finally {
        cloningRef.current = false;
      }
    },
    [cloneMutation, navigate, t]
  );

  const handleConfirmDelete = useCallback(async () => {
    const floorPlan = pendingDelete;
    // Invariant: the dialog is only open while a plan is pending.
    if (!floorPlan) return;
    setPendingDelete(null);
    setActionFailure(null);
    try {
      await deleteMutation.mutateAsync(floorPlan.id);
      setLiveMessage(t("floorPlan.list.deleted", { name: floorPlan.name }));
    } catch (err) {
      setActionFailure(actionFailureFrom(err, t("floorPlan.list.deleteFailed")));
    }
  }, [deleteMutation, pendingDelete, t]);

  const tableCountLabel = (floorPlan: FloorPlan) =>
    t("floorPlan.list.tableCount", { count: floorPlan.tables?.length ?? 0 });
  const updatedLabel = (floorPlan: FloorPlan) =>
    t("floorPlan.list.updated", {
      date: fmt.formatInstant(floorPlan.updatedAt, {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }),
    });

  const handleCreated = useCallback(
    (floorPlan: FloorPlan) => {
      const editor = availabilityPath({ view: "floorPlans", floorPlanId: floorPlan.id });
      // The link that opened the form gives way to the new plan, so Back never reopens it.
      if (openedFromLink) navigate(editor, { replace: true });
      else navigate(editor);
    },
    [navigate, openedFromLink]
  );

  const closeNewDialog = () => {
    setShowNewDialog(false);
    if (!openedFromLink) return;
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("new");
        return next;
      },
      { replace: true }
    );
    // Opened by a link, the dialog has no button to give focus back to.
    if (newButtonRef.current) focusAfter({ kind: "element", element: newButtonRef.current });
  };

  if (isLoading && floorPlans.length === 0) {
    return <FloorPlansLoadingSkeleton />;
  }

  return (
    <>
      {/* Live region for screen reader announcements */}
      <VisuallyHidden role="status" aria-live="polite" aria-atomic="true">
        {liveMessage}
      </VisuallyHidden>

      <PageHeader
        title={t("floorPlan.list.title")}
        description={t("floorPlan.list.description")}
        aside={
          <Button
            ref={newButtonRef}
            variant="primary"
            onClick={() => setShowNewDialog(true)}
            disabled={!selectedVenueId}
          >
            {t("floorPlan.list.newButton")}
          </Button>
        }
      />

      <PageBody data-testid="primary-content">
        {(showNewDialog || openedFromLink) && selectedVenueId && (
          <NewFloorPlanDialog
            venueId={selectedVenueId}
            onCreate={handleCreate}
            onCreated={handleCreated}
            onClose={closeNewDialog}
          />
        )}

        <ConfirmDialog
          open={pendingDelete !== null}
          variant="destructive"
          title={t("floorPlan.list.deleteTitle", { name: pendingDelete?.name ?? "" })}
          description={t("floorPlan.list.deleteDescription")}
          confirmLabel={t("floorPlan.list.deleteConfirm")}
          onConfirm={handleConfirmDelete}
          onCancel={() => setPendingDelete(null)}
        />

        {loadFailure && (
          <ErrorRetryBanner
            title={t("floorPlan.list.loadFailed")}
            error={loadFailure.detail}
            details={loadFailure.raw}
            onRetry={refetch}
          />
        )}

        {actionFailure && (
          <ErrorRetryBanner
            title={actionFailure.title}
            error={actionFailure.detail}
            details={actionFailure.raw}
          />
        )}

        {!isLoading && !error && floorPlans.length === 0 && (
          <EmptyState
            illustration="floor-plans"
            heading={t("floorPlan.list.emptyHeading")}
            description={t("floorPlan.list.emptyDescription")}
            action={
              <Button
                variant="primary"
                onClick={() => setShowNewDialog(true)}
                disabled={!selectedVenueId}
              >
                {t("floorPlan.list.createButton")}
              </Button>
            }
          />
        )}

        {!isLoading && floorPlans.length > 0 && (
          <div className={styles.cardGrid}>
            {floorPlans.map((floorPlan) => (
              <article
                key={floorPlan.id}
                className={`${styles.card} ${edge["cardEdge"] ?? ""}`}
                {...identityProps("floorPlan")}
                data-testid="floor-plan-card"
              >
                <Button
                  variant="ghost"
                  onClick={() =>
                    navigate(availabilityPath({ view: "floorPlans", floorPlanId: floorPlan.id }))
                  }
                  className={styles.cardOpenButton}
                  type="button"
                >
                  {/* No aria-label: the name is the visible card text (WCAG 2.5.3). The literal
                      spaces below keep its words apart in that name; every parent is flex or
                      block-of-blocks, so whitespace-only text renders nothing. */}
                  {/* Placeholder for floor plan preview */}
                  <div className={styles.cardPreview}>
                    <svg
                      className={styles.cardPreviewIcon}
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={1.5}
                        d="M4 5a1 1 0 011-1h14a1 1 0 011 1v2a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 13a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6zM16 13a1 1 0 011-1h2a1 1 0 011 1v6a1 1 0 01-1 1h-2a1 1 0 01-1-1v-6z"
                      />
                    </svg>
                  </div>
                  <div className={styles.cardBody}>
                    <div className={styles.cardMeta}>
                      <ChipBeside resource="floorPlan">
                        <Text
                          variant="body"
                          color="primary"
                          truncate
                          data-truncate
                          title={floorPlan.name}
                          className={styles.cardName}
                        >
                          {floorPlan.name}
                        </Text>
                      </ChipBeside>
                      {floorPlan.isActive && (
                        <>
                          {" "}
                          <Badge variant="success" size="sm">
                            {t("floorPlan.list.active")}
                          </Badge>
                        </>
                      )}
                    </div>{" "}
                    <div className={styles.cardDetails}>
                      <Text
                        variant="caption"
                        color="secondary"
                        truncate
                        data-truncate
                        title={tableCountLabel(floorPlan)}
                      >
                        {tableCountLabel(floorPlan)}
                      </Text>{" "}
                      <Text
                        variant="caption"
                        color="secondary"
                        truncate
                        data-truncate
                        title={updatedLabel(floorPlan)}
                      >
                        {updatedLabel(floorPlan)}
                      </Text>
                    </div>
                  </div>
                </Button>
                <div className={styles.cardActions}>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={cloneMutation.isPending}
                    onClick={() => handleClone(floorPlan.id)}
                    aria-label={t("floorPlan.list.cloneAria", { name: floorPlan.name })}
                  >
                    {t("floorPlan.list.clone")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setPendingDelete(floorPlan)}
                    disabled={floorPlan.isActive}
                    aria-label={t("floorPlan.list.deleteAria", { name: floorPlan.name })}
                    aria-describedby={
                      floorPlan.isActive ? `delete-reason-${floorPlan.id}` : undefined
                    }
                    title={floorPlan.isActive ? t("floorPlan.list.deleteActiveReason") : undefined}
                  >
                    {t("floorPlan.list.delete")}
                  </Button>
                  {floorPlan.isActive && (
                    <Text id={`delete-reason-${floorPlan.id}`} className={styles.srOnly}>
                      {t("floorPlan.list.deleteActiveReason")}
                    </Text>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </PageBody>
    </>
  );
}
