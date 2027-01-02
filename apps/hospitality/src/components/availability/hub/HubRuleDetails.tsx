import { Link } from "react-router";
import { Table, Tag, Text } from "@mattbutlerengineering/rialto";
import { useTranslation } from "react-i18next";
import { OPENED_FROM_HUB } from "../opened-from-hub.js";
import type {
  HubExceptionTableRow,
  HubRowDetail,
  HubSeasonalTableRow,
  HubWeekTable,
} from "./hub-row-text.js";
import styles from "./Hub.module.css";

interface HubRuleDetailsProps {
  readonly detail: HubRowDetail;
  /** Where a service's hours go; `null` leaves every service as plain text (a Host). */
  readonly serviceTo: ((venueServiceId: string) => string) | null;
}

function WeekHoursTable({
  table,
  serviceTo,
}: {
  readonly table: HubWeekTable;
  readonly serviceTo: HubRuleDetailsProps["serviceTo"];
}) {
  const { t } = useTranslation();
  const caption = table.caption ?? t("availabilityHub.hub.regular.weekCaption");
  return (
    <div className={styles.detailBlock}>
      {table.caption && (
        <Text variant="caption" color="secondary" className={styles.periodLabel}>
          {table.caption}
        </Text>
      )}
      <Table
        density="compact"
        caption={caption}
        captionHidden
        columns={[
          { key: "day", header: t("availabilityHub.hub.regular.day"), width: "5.5rem" },
          {
            key: "hours",
            header: t("availabilityHub.hub.regular.hours"),
            render: (row) => {
              const closed = Boolean(row.closed);
              const services = row.services as HubWeekTable["rows"][number]["services"];
              if (closed) {
                return (
                  <Text variant="caption" color="secondary">
                    {t("availabilityHub.hub.regular.closed")}
                  </Text>
                );
              }
              return (
                <ul className={styles.serviceHours}>
                  {services.map((service) => (
                    <li key={service.venueServiceId} className={styles.serviceLine}>
                      {serviceTo ? (
                        <Link
                          to={serviceTo(service.venueServiceId)}
                          state={OPENED_FROM_HUB}
                          aria-label={t("availabilityHub.hub.regular.openService", {
                            name: service.name,
                            hours: service.hours,
                          })}
                          className={styles.link}
                        >
                          {service.name}
                        </Link>
                      ) : (
                        <Text variant="body" as="span">
                          {service.name}
                        </Text>
                      )}
                      <Text className={styles.hours}>{service.hours}</Text>
                      {service.lastSeating && (
                        <Text variant="caption" color="secondary" as="span" className={styles.last}>
                          {service.lastSeating}
                        </Text>
                      )}
                    </li>
                  ))}
                </ul>
              );
            },
          },
        ]}
        data={table.rows.map((row) => ({ ...row, key: row.day }))}
        rowKey={(row) => String(row.key)}
      />
    </div>
  );
}

function SeasonalTable({ rows }: { readonly rows: readonly HubSeasonalTableRow[] }) {
  const { t } = useTranslation();
  return (
    <Table
      density="compact"
      caption={t("availabilityHub.hub.seasonal.caption")}
      captionHidden
      columns={[
        { key: "dates", header: t("availabilityHub.hub.seasonal.dates") },
        {
          key: "schedule",
          header: t("availabilityHub.hub.seasonal.schedule"),
          render: (row) => (
            <Text className={styles.seasonalSchedule}>
              {String(row.schedule)}
              {row.active ? <Tag>{t("availabilityHub.hub.seasonal.now")}</Tag> : null}
            </Text>
          ),
        },
      ]}
      data={rows.map((row, index) => ({ ...row, key: `${row.schedule}-${row.dates}-${index}` }))}
      rowKey={(row) => String(row.key)}
    />
  );
}

function ExceptionsTable({ rows }: { readonly rows: readonly HubExceptionTableRow[] }) {
  const { t } = useTranslation();
  return (
    <Table
      density="compact"
      caption={t("availabilityHub.hub.special.caption")}
      captionHidden
      columns={[
        { key: "date", header: t("availabilityHub.hub.special.date"), width: "5.5rem" },
        { key: "what", header: t("availabilityHub.hub.special.what") },
      ]}
      data={rows.map((row, index) => ({ ...row, key: `${row.date}-${index}` }))}
      rowKey={(row) => String(row.key)}
    />
  );
}

/** Rows 1–3 of the Availability hub, as scannable tables (#15737). */
export function HubRuleDetails({ detail, serviceTo }: HubRuleDetailsProps) {
  const { t } = useTranslation();
  if (detail.kind === "week") {
    return (
      <div className={styles.details}>
        {detail.tables.map((table) => (
          <WeekHoursTable
            key={table.caption ?? "week-in-force"}
            table={table}
            serviceTo={serviceTo}
          />
        ))}
      </div>
    );
  }
  if (detail.kind === "seasonal") {
    return (
      <div className={styles.details}>
        <SeasonalTable rows={detail.rows} />
        {detail.more > 0 && (
          <Text variant="caption" color="secondary">
            {t("availabilityHub.hub.seasonal.more", { count: detail.more })}
          </Text>
        )}
      </div>
    );
  }
  return (
    <div className={styles.details}>
      <ExceptionsTable rows={detail.rows} />
    </div>
  );
}

HubRuleDetails.displayName = "HubRuleDetails";
