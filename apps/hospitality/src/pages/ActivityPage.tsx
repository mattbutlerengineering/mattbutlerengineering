import { useCallback, useEffect, useMemo, useState } from "react";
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
} from "@mattbutlerengineering/rialto";
import { PageHeader } from "../components/PageHeader.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { useVenue } from "../contexts/VenueContext.js";
import { useActivity } from "../hooks/useActivity.js";
import { useSSEStatus } from "../hooks/useSSESync.js";
import { useNow } from "../hooks/useNow.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { formatInstant, formatServiceDate } from "../utils/format.js";
import styles from "./ActivityPage.module.css";

type TimePreset = "tonight" | "7d" | "30d" | "all" | "custom";
type CategoryFilter = "all" | ActivityCategory;
type ActorFilter = "all" | ActivityQueryActorType;

const PRESET_IDS: readonly Exclude<TimePreset, "custom">[] = ["tonight", "7d", "30d", "all"];
const CATEGORY_IDS: readonly CategoryFilter[] = ["all", "reservation", "table", "availability"];
const SEARCH_DEBOUNCE_MS = 250;

function localDateKey(date: Date, timeZone?: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function addDaysToDateKey(dateKey: string, delta: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const utc = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + delta));
  return utc.toISOString().slice(0, 10);
}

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

function formatRelativeTime(iso: string, now: Date, locale: string): string {
  const diffSec = Math.round((now.getTime() - Date.parse(iso)) / 1000);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (Math.abs(diffSec) < 60) return rtf.format(-Math.max(0, diffSec), "second");
  const diffMin = Math.round(diffSec / 60);
  if (Math.abs(diffMin) < 60) return rtf.format(-diffMin, "minute");
  const diffHr = Math.round(diffMin / 60);
  if (Math.abs(diffHr) < 24) return rtf.format(-diffHr, "hour");
  const diffDay = Math.round(diffHr / 24);
  return rtf.format(-diffDay, "day");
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

function destinationForItem(item: ActivityItem): string {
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
      if (detail?.floorPlanId) {
        return `/availability/floor-plans/${encodeURIComponent(detail.floorPlanId)}`;
      }
      return "/host";
    case "availability":
      if (detail?.serviceDate) {
        return `/availability/calendar?date=${encodeURIComponent(detail.serviceDate)}`;
      }
      return "/availability/history";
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
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { venues, selectedVenue, selectedVenueId, setVenueId } = useVenue();
  const { isConnected } = useSSEStatus();
  const now = useNow();

  const preset = parsePreset(searchParams.get("preset"));
  const venueFilter = searchParams.get("venue") ?? "";
  const categoryFilter = parseCategory(searchParams.get("category"));
  const actorFilter = parseActor(searchParams.get("actor"));
  const customFrom = searchParams.get("from") ?? "";
  const customTo = searchParams.get("to") ?? "";
  const urlQuery = searchParams.get("q") ?? "";

  const [searchDraft, setSearchDraft] = useState(urlQuery);
  const [syncedUrlQuery, setSyncedUrlQuery] = useState(urlQuery);

  // Sync draft when URL changes externally (e.g. Clear filters or navigation).
  if (syncedUrlQuery !== urlQuery) {
    setSyncedUrlQuery(urlQuery);
    setSearchDraft(urlQuery);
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
    if (searchDraft === urlQuery) return;
    const handle = window.setTimeout(() => {
      updateParams({ q: searchDraft.trim() || null });
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [searchDraft, urlQuery, updateParams]);

  const timeZone = selectedVenue?.ianaTimezone;
  const todayKey = localDateKey(now, timeZone);
  const yesterdayKey = addDaysToDateKey(todayKey, -1);

  const effectiveDates = useMemo(() => {
    switch (preset) {
      case "tonight":
        return { from: todayKey, to: todayKey };
      case "7d":
        return { from: addDaysToDateKey(todayKey, -6), to: todayKey };
      case "30d":
        return { from: addDaysToDateKey(todayKey, -29), to: todayKey };
      case "custom":
        return { from: customFrom || undefined, to: customTo || undefined };
      case "all":
        return { from: undefined, to: undefined };
    }
  }, [preset, todayKey, customFrom, customTo]);

  const venueGroupId = selectedVenue?.venueGroupId ?? undefined;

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
    }),
    [
      venueGroupId,
      venueFilter,
      selectedVenueId,
      categoryFilter,
      actorFilter,
      effectiveDates,
      urlQuery,
    ]
  );

  const activity = useActivity(queryParams);
  const loadFailure = activity.error ? describeApiError(activity.error) : null;

  const firstPage = activity.pages[0];
  const items = useMemo(() => activity.pages.flatMap((page) => page.items), [activity.pages]);

  const availableVenues = useMemo(() => {
    if (firstPage && firstPage.venues.length > 0) return firstPage.venues;
    if (venueGroupId) {
      return venues
        .filter((v) => v.venueGroupId === venueGroupId)
        .map((v) => ({ id: v.id, name: v.name }));
    }
    return selectedVenue ? [{ id: selectedVenue.id, name: selectedVenue.name }] : [];
  }, [firstPage, venueGroupId, venues, selectedVenue]);

  const isMultiVenue = availableVenues.length > 1;
  const scopeTitle = firstPage?.venueGroup?.name ?? selectedVenue?.name ?? t("activity.title");

  const groupedByDay = useMemo(() => {
    const groups: Array<{ dayKey: string; items: ActivityItem[] }> = [];
    const byKey = new Map<string, ActivityItem[]>();
    for (const item of items) {
      const key = localDateKey(new Date(item.occurredAt), timeZone);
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
      navigate(destinationForItem(item));
    },
    [selectedVenueId, setVenueId, navigate]
  );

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
    <div>
      <PageHeader
        title={t("activity.title")}
        description={t("activity.description", { scope: scopeTitle })}
        aside={headerAside}
      />

      <div data-testid="primary-content">
        <div className={styles.controls}>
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
              preset === "tonight"
                ? t("activity.empty.tonightHeading")
                : t("activity.empty.filteredHeading")
            }
            description={
              preset === "tonight"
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
          <section
            key={group.dayKey}
            className={styles.dayGroup}
            aria-labelledby={`activity-day-${group.dayKey}`}
          >
            <Heading
              level={2}
              size={4}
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
                  locale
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
                      <div className={styles.entryTop}>
                        <div className={styles.entryBadges}>
                          <Badge variant={categoryBadgeVariant(item.category)}>
                            {t(`activity.categories.${item.category}`)}
                          </Badge>
                          {isMultiVenue && <Badge variant="neutral">{item.venueName}</Badge>}
                          {item.actedVia === "agent" && (
                            <Badge variant="accent">{t("activity.viaAgent")}</Badge>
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
                        {item.summary}
                      </Text>
                      <div className={styles.entryMeta}>
                        <Text variant="caption" color="secondary">
                          {t("activity.byActor", { actor: actorLabel(item) })}
                        </Text>
                      </div>
                    </Button>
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
      </div>
    </div>
  );
}
