import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";
import type { ActivityCategory, ActivityItem, ActivityQueryActorType } from "@mbe/types";
import {
  Badge,
  Button,
  EmptyState,
  Heading,
  Input,
  Select,
  Skeleton,
  SkeletonGroup,
  StatusLED,
  Text,
  useToast,
} from "@mattbutlerengineering/rialto";
import { PageBody } from "../components/PageBody.js";
import { PageHeader } from "../components/PageHeader.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { useVenue } from "../contexts/VenueContext.js";
import { useActivity } from "../hooks/useActivity.js";
import { useApiClient } from "../hooks/useApiClient.js";
import { useRevertAvailabilityChange } from "../hooks/useAvailability.js";
import { useSSEStatus } from "../hooks/useSSESync.js";
import { useStaffTonight } from "../hooks/useStaffTonight.js";
import { useManagerAccess } from "../hooks/useIsManager.js";
import { useNow } from "../hooks/useNow.js";
import { availabilityPath } from "../components/availability/availability-address.js";
import { reportRevertFailure } from "../components/availability/stranded-revert.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { activitySearchCodes, activitySummary } from "../utils/activity-summary.js";
import { formatInstant, formatRelativeTime, formatServiceDate } from "../utils/format.js";
import { addDays, venueDate } from "../utils/service-day.js";
import styles from "./ActivityPage.module.css";

type TimePreset = "tonight" | "7d" | "30d" | "all" | "custom";
type CategoryFilter = "all" | ActivityCategory;
type ActorFilter = "all" | ActivityQueryActorType;

const PRESET_IDS: readonly Exclude<TimePreset, "custom">[] = ["tonight", "7d", "30d", "all"];
const CATEGORY_IDS: readonly CategoryFilter[] = ["all", "reservation", "table", "availability"];
const SEARCH_DEBOUNCE_MS = 250;

function parsePreset(raw: string | null): TimePreset {
  if (raw === "7d" || raw === "30d" || raw === "all" || raw === "custom") return raw;
  return "tonight";
}

function parseCategory(raw: string | null): CategoryFilter {
  if (raw === "reservation" || raw === "table" || raw === "availability") return raw;
  return "all";
}

function parseActor(raw: string | null): ActorFilter {
  if (raw === "staff" || raw === "guest" || raw === "agent" || raw === "system") return raw;
  return "all";
}

function categoryBadgeVariant(category: ActivityCategory): "accent" | "neutral" | "warning" {
  switch (category) {
    case "reservation":
      return "accent";
    case "table":
      return "neutral";
    case "availability":
      return "warning";
  }
}

function destinationForItem(item: ActivityItem, isHost: boolean): string {
  const detail = item.detail;
  switch (item.category) {
    case "reservation":
      if (detail?.serviceDate && detail?.reservationId) {
        return `/timeline?date=${encodeURIComponent(detail.serviceDate)}&selected=${encodeURIComponent(detail.reservationId)}`;
      }
      if (detail?.serviceDate) {
        return `/reservations?date=${encodeURIComponent(detail.serviceDate)}`;
      }
      return "/reservations";
    case "table":
      if (detail?.floorPlanId && !isHost) {
        return availabilityPath({ view: "floorPlans", floorPlanId: detail.floorPlanId });
      }
      return "/host";
    case "availability":
      if (detail?.serviceDate) {
        return availabilityPath({ view: "calendar", date: detail.serviceDate });
      }
      return availabilityPath({ view: "hub" });
  }
}

function ActivityLoadingSkeleton() {
  return (
    <SkeletonGroup className={styles.skeletonList}>
      {Array.from({ length: 5 }, (_, i) => (
        <Skeleton key={i} className={styles.skeletonRow} />
      ))}
    </SkeletonGroup>
  );
}

/**
 * Venue Group Activity Timeline (`/activity`, #13898).
 * Unified operational log across reservation events, table transitions, and
 * availability changes with cursor pagination, URL-synced filters, and
 * clickable navigation to the relevant surface.
 */
export function ActivityPage() {
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { venues, selectedVenue, selectedVenueId, setVenueId } = useVenue();
  const { isManager, isPending } = useManagerAccess();
  const api = useApiClient();
  const revertAvailability = useRevertAvailabilityChange();
  const [revertingId, setRevertingId] = useState<string | null>(null);
  const revertingRef = useRef(false);
  // The floor plan editor is a manager's page, so a host goes to the Host Stand instead.
  const isHost = !isManager && !isPending;
  // The role can differ at another venue: its table event waits here until that role is read.
  const [awaitingRole, setAwaitingRole] = useState<ActivityItem | null>(null);
  const { isConnected } = useSSEStatus();
  const now = useNow();

  const preset = parsePreset(searchParams.get("preset"));
  const categoryFilter = parseCategory(searchParams.get("category"));
  const actorFilter = parseActor(searchParams.get("actor"));
  const customFrom = searchParams.get("from") ?? "";
  const customTo = searchParams.get("to") ?? "";
  const urlQuery = searchParams.get("q") ?? "";

  const [searchDraft, setSearchDraft] = useState(urlQuery);
  const [syncedUrlQuery, setSyncedUrlQuery] = useState(urlQuery);

  // The page's own search on its way into the URL, until it lands there.
  const [sentQuery, setSentQuery] = useState<string | null>(null);

  // Sync draft when URL changes externally (e.g. Clear filters or navigation).
  if (syncedUrlQuery !== urlQuery) {
    setSyncedUrlQuery(urlQuery);
    setSentQuery(null);
    // Our own search must not touch the box: more may have been typed since, if only a space.
    if (urlQuery !== sentQuery) setSearchDraft(urlQuery);
  }

  const updateParams = useCallback(
    (patch: Record<string, string | null>) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [key, value] of Object.entries(patch)) {
            if (!value) {
              next.delete(key);
            } else {
              next.set(key, value);
            }
          }
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  // Debounce search query into URL params.
  useEffect(() => {
    if (searchDraft.trim() === urlQuery) return;
    const handle = window.setTimeout(() => {
      setSentQuery(searchDraft.trim());
      updateParams({ q: searchDraft.trim() || null });
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [searchDraft, urlQuery, updateParams]);

  const timeZone = selectedVenue?.ianaTimezone;
  const todayKey = venueDate(now, timeZone);
  // Past midnight a late service is still tonight, so its evening stays in the log.
  const { serviceDate } = useStaffTonight(selectedVenueId);
  const tonightFrom = serviceDate && serviceDate < todayKey ? serviceDate : todayKey;
  const yesterdayKey = addDays(todayKey, -1);

  const effectiveDates = useMemo(() => {
    switch (preset) {
      case "tonight":
        return { from: tonightFrom, to: todayKey };
      case "7d":
        return { from: addDays(todayKey, -6), to: todayKey };
      case "30d":
        return { from: addDays(todayKey, -29), to: todayKey };
      case "custom":
        return { from: customFrom || undefined, to: customTo || undefined };
      case "all":
        return { from: undefined, to: undefined };
    }
  }, [preset, tonightFrom, todayKey, customFrom, customTo]);

  const venueGroupId = selectedVenue?.venueGroupId ?? undefined;
  // From the app's own list: the server names only the venue it was asked for.
  const availableVenues = useMemo(() => {
    if (venueGroupId) return venues.filter((v) => v.venueGroupId === venueGroupId);
    return selectedVenue ? [selectedVenue] : [];
  }, [venueGroupId, venues, selectedVenue]);
  const isMultiVenue = availableVenues.length > 1;
  // A filter left from another group's venue names nothing here.
  const venueParam = searchParams.get("venue");
  const venueFilter = availableVenues.some((v) => v.id === venueParam) ? venueParam : null;

  const shown = activitySearchCodes(urlQuery, t);
  const queryParams = useMemo(
    () => ({
      ...(venueGroupId ? { venueGroupId } : {}),
      ...(venueFilter
        ? { venueId: venueFilter }
        : !venueGroupId && selectedVenueId
          ? { venueId: selectedVenueId }
          : {}),
      ...(categoryFilter !== "all" ? { categories: categoryFilter } : {}),
      ...(actorFilter !== "all" ? { actorType: actorFilter } : {}),
      ...(effectiveDates.from ? { from: effectiveDates.from } : {}),
      ...(effectiveDates.to ? { to: effectiveDates.to } : {}),
      ...(urlQuery ? { q: urlQuery } : {}),
      ...(shown ? { shown } : {}),
    }),
    [
      venueGroupId,
      venueFilter,
      selectedVenueId,
      categoryFilter,
      actorFilter,
      effectiveDates,
      urlQuery,
      shown,
    ]
  );

  const activity = useActivity(queryParams);

  // A phone keeps the filters behind one button; wider screens always show them.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersId = useId();
  const filtersSet = [
    preset !== "tonight",
    categoryFilter !== "all",
    actorFilter !== "all",
    isMultiVenue && venueFilter !== null,
    urlQuery !== "",
  ].filter(Boolean).length;
  const loadFailure = activity.error ? describeApiError(activity.error) : null;

  const firstPage = activity.pages[0];
  const items = useMemo(() => activity.pages.flatMap((page) => page.items), [activity.pages]);

  const scopeTitle = firstPage?.venueGroup?.name ?? selectedVenue?.name ?? t("activity.title");

  const groupedByDay = useMemo(() => {
    const groups: Array<{ dayKey: string; items: ActivityItem[] }> = [];
    const byKey = new Map<string, ActivityItem[]>();
    for (const item of items) {
      const key = venueDate(new Date(item.occurredAt), timeZone);
      const bucket = byKey.get(key);
      if (bucket) {
        bucket.push(item);
      } else {
        const nextBucket = [item];
        byKey.set(key, nextBucket);
        groups.push({ dayKey: key, items: nextBucket });
      }
    }
    return groups;
  }, [items, timeZone]);

  const locale = i18n.language;

  const dayLabel = useCallback(
    (dayKey: string) => {
      if (dayKey === todayKey) return t("activity.days.today");
      if (dayKey === yesterdayKey) return t("activity.days.yesterday");
      return formatServiceDate(dayKey, locale);
    },
    [todayKey, yesterdayKey, locale, t]
  );

  const actorLabel = useCallback(
    (item: ActivityItem) => {
      if (item.actorName) return item.actorName;
      switch (item.actorType) {
        case "staff":
          return t("activity.actors.staff");
        case "guest":
          return t("activity.actors.guest");
        case "system":
          return t("activity.actors.system");
      }
    },
    [t]
  );

  const handleEntryClick = useCallback(
    (item: ActivityItem) => {
      if (item.venueId !== selectedVenueId) {
        setVenueId(item.venueId);
      }
      if (item.category === "table" && (isPending || item.venueId !== selectedVenueId)) {
        setAwaitingRole(item);
        return;
      }
      setAwaitingRole(null);
      navigate(destinationForItem(item, isHost));
    },
    [selectedVenueId, setVenueId, navigate, isHost, isPending]
  );

  useEffect(() => {
    if (!awaitingRole || isPending || awaitingRole.venueId !== selectedVenueId) return;
    navigate(destinationForItem(awaitingRole, isHost));
  }, [awaitingRole, isPending, isHost, selectedVenueId, navigate]);

  const handlePresetClick = useCallback(
    (next: Exclude<TimePreset, "custom">) => {
      updateParams({
        preset: next === "tonight" ? null : next,
        from: null,
        to: null,
      });
    },
    [updateParams]
  );

  const handleRevertAvailability = useCallback(
    async (item: ActivityItem) => {
      const changeId = item.detail?.availabilityChangeId;
      if (!changeId || revertingRef.current) return;
      revertingRef.current = true;
      setRevertingId(changeId);
      try {
        const state = await api.availability.getConfigV2(item.venueId);
        await revertAvailability.mutateAsync({
          venueId: item.venueId,
          changeId,
          expectedVersion: state.version,
        });
        toast({ title: t("availability.undo.done"), variant: "success", duration: 5000 });
        await activity.refetch();
      } catch (err) {
        reportRevertFailure(err, t, toast, item.venueId);
      } finally {
        revertingRef.current = false;
        setRevertingId(null);
      }
    },
    [api, revertAvailability, toast, t, activity]
  );

  const headerAside =
    preset === "tonight" ? (
      <div className={styles.headerAside}>
        <div className={styles.liveIndicator}>
          <StatusLED variant={isConnected ? "success" : "warning"} size="xs" pulse={isConnected} />
          <Text variant="caption" color="secondary">
            {isConnected ? t("activity.live.connected") : t("activity.live.reconnecting")}
          </Text>
        </div>
      </div>
    ) : undefined;

  return (
    <>
      <PageHeader
        title={t("activity.title")}
        description={t("activity.description", { scope: scopeTitle })}
        aside={headerAside}
      />

      <PageBody data-testid="primary-content">
        <div className={styles.filterToggle}>
          <Button
            variant="secondary"
            aria-expanded={filtersOpen}
            aria-controls={filtersId}
            onClick={() => setFiltersOpen(!filtersOpen)}
          >
            {filtersSet > 0
              ? t("activity.filters.toggleSet", { set: filtersSet })
              : t("activity.filters.toggle")}
          </Button>
        </div>
        <div
          id={filtersId}
          className={filtersOpen ? styles.controls : `${styles.controls} ${styles.controlsClosed}`}
        >
          <div className={styles.presetRow} role="group" aria-label={t("activity.presets.label")}>
            {PRESET_IDS.map((id) => (
              <Button
                key={id}
                variant={preset === id ? "primary" : "secondary"}
                size="sm"
                aria-pressed={preset === id}
                onClick={() => handlePresetClick(id)}
              >
                {t(`activity.presets.${id}`)}
              </Button>
            ))}
          </div>

          <div
            className={styles.categoryRow}
            role="group"
            aria-label={t("activity.categories.label")}
          >
            {CATEGORY_IDS.map((cat) => (
              <Button
                key={cat}
                variant={categoryFilter === cat ? "primary" : "secondary"}
                size="sm"
                aria-pressed={categoryFilter === cat}
                onClick={() => updateParams({ category: cat === "all" ? null : cat })}
              >
                {t(`activity.categories.${cat}`)}
              </Button>
            ))}
          </div>

          <div className={styles.filterGrid}>
            {isMultiVenue && (
              <Select
                label={t("activity.filters.venueLabel")}
                value={venueFilter || "all"}
                onChange={(val) => updateParams({ venue: val === "all" ? null : val })}
                options={[
                  { value: "all", label: t("activity.filters.allVenues") },
                  ...availableVenues.map((v) => ({ value: v.id, label: v.name })),
                ]}
              />
            )}

            <Select
              label={t("activity.filters.actorLabel")}
              value={actorFilter}
              onChange={(val) => updateParams({ actor: val === "all" ? null : val })}
              options={[
                { value: "all", label: t("activity.filters.allActors") },
                { value: "staff", label: t("activity.actors.staff") },
                { value: "guest", label: t("activity.actors.guest") },
                { value: "agent", label: t("activity.actors.agent") },
                { value: "system", label: t("activity.actors.system") },
              ]}
            />

            <div className={styles.dateField}>
              <Input
                type="date"
                label={t("activity.filters.fromLabel")}
                value={preset === "custom" ? customFrom : (effectiveDates.from ?? "")}
                onChange={(e) =>
                  updateParams({
                    preset: "custom",
                    from: e.target.value || null,
                    to: preset === "custom" ? customTo || null : (effectiveDates.to ?? null),
                  })
                }
              />
            </div>

            <div className={styles.dateField}>
              <Input
                type="date"
                label={t("activity.filters.toLabel")}
                value={preset === "custom" ? customTo : (effectiveDates.to ?? "")}
                onChange={(e) =>
                  updateParams({
                    preset: "custom",
                    from: preset === "custom" ? customFrom || null : (effectiveDates.from ?? null),
                    to: e.target.value || null,
                  })
                }
              />
            </div>

            <Input
              type="search"
              label={t("activity.filters.searchLabel")}
              placeholder={t("activity.filters.searchPlaceholder")}
              value={searchDraft}
              onChange={(e) => setSearchDraft(e.target.value)}
            />
          </div>
        </div>

        {loadFailure && (
          <ErrorRetryBanner
            title={t("activity.loadFailed")}
            error={loadFailure.detail}
            details={loadFailure.raw}
            onRetry={() => void activity.refetch()}
          />
        )}

        {activity.isLoading && items.length === 0 && <ActivityLoadingSkeleton />}

        {!activity.isLoading && !loadFailure && items.length === 0 && (
          <EmptyState
            heading={
              activity.hasNextPage
                ? t("activity.empty.moreHeading")
                : preset === "tonight"
                  ? t("activity.empty.tonightHeading")
                  : t("activity.empty.filteredHeading")
            }
            description={
              activity.hasNextPage
                ? t("activity.empty.moreDescription")
                : preset === "tonight"
                  ? t("activity.empty.tonightDescription")
                  : t("activity.empty.filteredDescription")
            }
            action={
              preset === "tonight" ? (
                <div className={styles.emptyActions}>
                  <Button variant="secondary" size="sm" onClick={() => handlePresetClick("7d")}>
                    {t("activity.presets.7d")}
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => handlePresetClick("all")}>
                    {t("activity.presets.all")}
                  </Button>
                </div>
              ) : undefined
            }
          />
        )}

        {groupedByDay.map((group) => (
          <section key={group.dayKey} aria-labelledby={`activity-day-${group.dayKey}`}>
            <Heading
              level={2}
              size={5}
              id={`activity-day-${group.dayKey}`}
              className={styles.dayHeading}
            >
              {dayLabel(group.dayKey)}
            </Heading>
            <ol className={styles.timelineList}>
              {group.items.map((item) => {
                const exactTime = formatInstant(
                  item.occurredAt,
                  { hour: "numeric", minute: "2-digit" },
                  locale,
                  timeZone
                );
                const relTime = formatRelativeTime(item.occurredAt, now, locale);
                return (
                  <li key={item.id} className={styles.entryItem}>
                    <Button
                      type="button"
                      className={styles.entryButton}
                      onClick={() => handleEntryClick(item)}
                      data-testid={`activity-entry-${item.id}`}
                    >
                      <div className={styles.entryContent}>
                        <div className={styles.entryTop}>
                          <div className={styles.entryBadges}>
                            <Badge variant={categoryBadgeVariant(item.category)}>
                              {t(`activity.categories.${item.category}`)}
                            </Badge>
                            {isMultiVenue && <Badge variant="neutral">{item.venueName}</Badge>}
                            {item.actedVia === "agent" && (
                              <Badge variant="accent">{t("activity.viaAgent")}</Badge>
                            )}
                            {item.detail?.notifiedGuests && (
                              <Badge variant="neutral">
                                {t("availability.history.guestsTold")}
                              </Badge>
                            )}
                            {item.detail?.reverted && (
                              <Badge variant="neutral">{t("availability.history.undone")}</Badge>
                            )}
                          </div>
                          <div className={styles.entryTime}>
                            <Text variant="caption" color="secondary">
                              {relTime}
                            </Text>
                            <Text variant="caption" color="tertiary">
                              {exactTime}
                            </Text>
                          </div>
                        </div>
                        <Text variant="body" color="primary" className={styles.entrySummary}>
                          {activitySummary(item, t)}
                        </Text>
                        <div className={styles.entryMeta}>
                          <Text variant="caption" color="secondary">
                            {t("activity.byActor", { actor: actorLabel(item) })}
                          </Text>
                        </div>
                      </div>
                    </Button>
                    {!isPending &&
                      isManager &&
                      item.category === "availability" &&
                      item.detail?.availabilityChangeId &&
                      !item.detail.reverted && (
                        <div className={styles.entryActions}>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            aria-disabled={
                              revertingId === item.detail.availabilityChangeId || undefined
                            }
                            onClick={() => {
                              if (revertingId !== item.detail?.availabilityChangeId) {
                                void handleRevertAvailability(item);
                              }
                            }}
                          >
                            {t("availability.history.revert")}
                          </Button>
                        </div>
                      )}
                  </li>
                );
              })}
            </ol>
          </section>
        ))}

        {activity.hasNextPage && (
          <div className={styles.paginationRow}>
            <Button
              variant="secondary"
              onClick={() => void activity.fetchNextPage()}
              isLoading={activity.isFetchingNextPage}
            >
              {t("activity.loadOlder")}
            </Button>
          </div>
        )}
      </PageBody>
    </>
  );
}
