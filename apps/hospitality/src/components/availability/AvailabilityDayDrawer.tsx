import { useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Link } from "react-router";
import {
  Button,
  Drawer,
  Heading,
  Skeleton,
  SkeletonGroup,
  Stack,
  Text,
} from "@mattbutlerengineering/rialto";
import type { LayerV2, ResolvedDaySummaryV2, ResolvedDayV2 } from "@mbe/availability";
import type {
  AvailabilityBlock,
  AvailabilityConfigV2State,
  DateException,
  TeamRole,
} from "@mbe/types";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { useViewport } from "../../hooks/useViewport.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { availabilityPath } from "./availability-address.js";
import { dayLayerText } from "./day-layer-text.js";
import { useHolidayNames } from "./use-holidays.js";
import styles from "./AvailabilityDayDrawer.module.css";

/** What a Manager needs to act on the day; without it the drawer is read-only. */
export interface DayEditing {
  readonly venueId: string;
  readonly state: AvailabilityConfigV2State;
  readonly timezone: string;
  readonly today: string;
  readonly onDirtyChange?: (dirty: boolean) => void;
  readonly onFinished?: (saved: boolean) => void;
  readonly fixedDates?: readonly string[];
  readonly onStale?: () => void;
  /** "Close…" (F5): open the Close dialog for this date. */
  readonly onCloseDay?: (date: string) => void;
  /** Open the Schedules page for a schedule layer. */
  readonly onEditSchedule?: (scheduleId: string) => void;
  readonly hoursDiffer?: boolean;
}

export interface AvailabilityDayDrawerProps {
  /** The service date whose drawer is open; `null` closes it. */
  readonly date: string | null;
  /** The engine's V2 resolution of that date, with its `explanation` layers. */
  readonly day: ResolvedDayV2 | undefined;
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly viewerRole: TeamRole | undefined;
  readonly editing?: DayEditing;
  readonly dateExceptions?: readonly DateException[];
  readonly availabilityBlocks?: readonly AvailabilityBlock[];
  readonly sectionNames?: ReadonlyMap<string, string>;
  readonly onExplain?: (date: string) => void;
  readonly onRetry?: () => void;
  readonly onClose: () => void;
}

function serviceNames(day: ResolvedDaySummaryV2, locale: string): string {
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(
    day.services.map((s) => s.name)
  );
}

function summaryText(day: ResolvedDayV2, weekday: string, locale: string, t: TFunction): string[] {
  if (day.services.length === 0) {
    return [
      day.explanation.length === 0
        ? t("availability.drawer.closedRegular", { weekday })
        : t("availability.drawer.summaryClosed"),
    ];
  }
  const changes = day.explanation.filter((layer) => layer.kind !== "weekly_schedule").length;
  return [
    t("availability.drawer.summaryOpen", { services: serviceNames(day, locale) }),
    ...(changes > 0 ? [t("availability.drawer.changes", { count: changes, weekday })] : []),
  ];
}

export function DayBody({
  day,
  date,
  dateExceptions,
  availabilityBlocks,
  sectionNames,
  layerActions,
  alwaysShowStack = false,
}: {
  readonly alwaysShowStack?: boolean;
  readonly day: ResolvedDayV2;
  readonly date: string;
  readonly dateExceptions?: readonly DateException[];
  readonly availabilityBlocks?: readonly AvailabilityBlock[];
  readonly sectionNames?: ReadonlyMap<string, string>;
  readonly layerActions?: (layer: LayerV2) => ReactNode;
}) {
  const { t } = useTranslation();
  const format = useVenueFormat();
  const weekday = format.formatCalendarDate(date, { weekday: "long" });
  const showStack = alwaysShowStack || day.explanation.length >= 2;

  const textContext = { dateExceptions, availabilityBlocks, sectionNames, t, format };
  const layers = day.explanation.map((layer) => ({
    layer,
    text: dayLayerText(layer, textContext),
  }));

  const noteOf = (layer: LayerV2): string | null | undefined => {
    if (layer.kind === "date_exception") {
      return dateExceptions?.find((ex) => ex.id === layer.id)?.staffNote;
    }
    if (layer.kind === "availability_block") {
      return availabilityBlocks?.find((b) => b.id === layer.id)?.staffNote;
    }
    return undefined;
  };

  return (
    <Stack gap="md">
      <Stack gap="xs">
        {summaryText(day, weekday, format.locale, t).map((sentence) => (
          <Text key={sentence} variant="body" color="primary">
            {sentence}
          </Text>
        ))}
        {day.guestMessage && (
          <Text variant="caption" color="secondary">
            {t("availability.drawer.guestMessage", { message: day.guestMessage })}
          </Text>
        )}
      </Stack>
      {showStack && (
        <section aria-labelledby="why-this-day">
          <Heading level={3} size={6} id="why-this-day">
            {t("availability.drawer.whyTitle")}
          </Heading>
          <ol className={styles.layers}>
            {layers.map(({ layer, text }) => (
              <li
                key={`${layer.kind}:${layer.id}`}
                className={styles.layer}
                data-testid="day-layer"
              >
                <Text as="span" variant="body" color="primary" data-layer-label>
                  {text.label}
                </Text>
                <Text as="span" variant="caption" color="secondary">
                  {text.effect}
                </Text>
                {noteOf(layer) && (
                  <Text as="span" variant="caption" color="secondary">
                    {t("availability.drawer.staffNote", { note: noteOf(layer) })}
                  </Text>
                )}
                {layerActions?.(layer)}
              </li>
            ))}
          </ol>
        </section>
      )}
    </Stack>
  );
}

/**
 * Day drawer (ADR-041 V2): 3 clean layers —
 * 1. Day schedule / winning `DateException`
 * 2. Active `AvailabilityBlock`s
 * 3. Quick actions (Close…, Manage schedules, Manage exceptions, Manage blocks, Explain)
 */
export function AvailabilityDayDrawer(props: AvailabilityDayDrawerProps) {
  const viewport = useViewport();
  const { date, day, isLoading, error, viewerRole, editing, onRetry, onClose } = props;
  const { t } = useTranslation();
  const format = useVenueFormat();

  const picked = editing?.fixedDates && editing.fixedDates.length > 1 ? editing.fixedDates : null;
  const holidays = useHolidayNames(useMemo(() => (date ? [date] : []), [date]));
  const holiday = date && !picked ? holidays.get(date) : undefined;
  const past = editing !== undefined && date !== null && !picked && date < editing.today;

  let body;
  if (date === null) {
    body = null;
  } else if (error && !day) {
    body = (
      <ErrorRetryBanner
        title={t("availability.drawer.loadError")}
        error={error}
        onRetry={onRetry}
      />
    );
  } else if (isLoading || !day) {
    body = (
      <SkeletonGroup>
        <Skeleton variant="text" width="100%" height={96} />
      </SkeletonGroup>
    );
  } else {
    body = (
      <>
        {error && (
          <ErrorRetryBanner
            title={t("availability.drawer.refreshError")}
            error={error}
            onRetry={editing?.onStale}
          />
        )}
        {!picked && (
          <DayBody
            day={day}
            date={date}
            dateExceptions={props.dateExceptions ?? editing?.state.config.dateExceptions}
            availabilityBlocks={
              props.availabilityBlocks ?? editing?.state.config.availabilityBlocks
            }
            sectionNames={props.sectionNames}
          />
        )}
        {!picked && props.onExplain && (
          <div className={styles.dayActions}>
            <Button variant="secondary" onClick={() => props.onExplain?.(date)}>
              {t("availabilityExplain.open")}
            </Button>
          </div>
        )}
        {viewerRole === "manager" && editing && !picked && !past && (
          <div className={styles.dayActions}>
            {editing.onCloseDay && day.services.length > 0 && (
              <Button variant="secondary" onClick={() => editing.onCloseDay?.(date)}>
                {t("availability.close.open")}
              </Button>
            )}
            <Link to={availabilityPath({ view: "schedules" })}>
              <Button variant="secondary">{t("availabilityV2.routes.schedules")}</Button>
            </Link>
            <Link to={availabilityPath({ view: "exceptions" })}>
              <Button variant="secondary">{t("availabilityV2.routes.exceptions")}</Button>
            </Link>
            <Link to={availabilityPath({ view: "blocks" })}>
              <Button variant="secondary">{t("availabilityV2.routes.blocks")}</Button>
            </Link>
          </div>
        )}
      </>
    );
  }

  return (
    <Drawer
      open={date !== null}
      onClose={onClose}
      size={viewport === "phone" ? "full" : "default"}
      title={
        date === null
          ? undefined
          : picked
            ? t("availability.selection.count", { count: picked.length })
            : format.formatCalendarDate(date, { weekday: "long", month: "long", day: "numeric" })
      }
      description={holiday}
    >
      <Stack gap="md">
        {body}
        {viewerRole === "host" && (
          <Text variant="caption" color="secondary">
            {t("availability.hostNote")}
          </Text>
        )}
      </Stack>
    </Drawer>
  );
}
