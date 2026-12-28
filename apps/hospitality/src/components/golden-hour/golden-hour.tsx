import { useTranslation } from "react-i18next";
import { useState } from "react";
import { Button } from "@mattbutlerengineering/rialto";
import { RESERVATIONS_QUERY_KEY } from "../../hooks/useReservations.js";
import { useMutation, useQueryClient, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { Opening, Venue } from "@mbe/types";
import { useApiClient } from "../../hooks/useApiClient.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { majorToMinorUnits } from "../../utils/format.js";
import styles from "./golden-hour.module.css";
export function GoldenHour({
  venue,
  date,
  now,
  renderGrid,
}: {
  venue: Venue;
  date: string;
  now?: Date;
  renderGrid?: (openings?: Opening[]) => ReactNode;
}) {
  const { t } = useTranslation();
  const { formatTime: time, formatMoney, currency } = useVenueFormat(venue);
  const api = useApiClient();
  const [size, setSize] = useState(venue.settings?.goldenHourExperiences?.[0]?.minPartySize ?? 2);
  const [show, setShow] = useState(false);
  const live = !!now;
  const client = useQueryClient();
  const departure = useMutation({
    mutationFn: (id: string) => api.reservations.update(id, { status: "COMPLETED" }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["golden-hour", venue.id] }),
        client.invalidateQueries({ queryKey: [RESERVATIONS_QUERY_KEY] }),
      ]);
    },
  });
  const { data, error } = useQuery({
    queryKey: ["golden-hour", venue.id, date, size, live, venue.settings?.goldenHourExperiences],
    queryFn: () => api.availability.goldenHour(venue.id, date, size, live),
    refetchInterval: live ? 15000 : 60000,
  });
  if (!data || error)
    return (
      <>
        {error && <span role="status">{t("goldenHour.error")}</span>}
        {renderGrid?.()}
      </>
    );

  if (now)
    return data.commitments.length ? (
      <aside className={styles.panel} aria-live="polite">
        {data.commitments.map((c) => {
          const left = (Date.parse(c.end) - now.getTime()) / 60000;
          const prompt = !c.seated
            ? ""
            : left <= 0
              ? t("goldenHour.due")
              : left <= 15
                ? t("goldenHour.check")
                : left <= 30
                  ? t("goldenHour.visit")
                  : "";
          return (
            <div key={c.id} className={styles.row}>
              <strong>
                {c.table} · {c.name}
              </strong>{" "}
              {t("goldenHour.leave", { time: time(c.end) })} {prompt}
              {c.seated && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={departure.isPending}
                  onClick={() => departure.mutate(c.id)}
                >
                  {t("goldenHour.confirm", { table: c.table })}
                </Button>
              )}
              {departure.isError && departure.variables === c.id && (
                <span role="alert">{t("goldenHour.retry")}</span>
              )}
            </div>
          );
        })}
      </aside>
    ) : null;
  const money = (amount: number) => formatMoney(majorToMinorUnits(amount, currency));
  return (
    <>
      <details open={show} onToggle={(e) => setShow(e.currentTarget.open)} className={styles.panel}>
        <summary>
          {t("goldenHour.summary", {
            openings: data.openings.length,
            covers: data.openings.length * size,
            amount: money(data.openings.reduce((sum, o) => sum + size * o.experience.spend, 0)),
          })}
        </summary>
        <div className={styles.row}>
          <label>
            {t("goldenHour.size")}
            <select value={size} onChange={(e) => setSize(Number(e.target.value))}>
              {Array.from(
                { length: Math.min(100, venue.settings?.maxPartySize ?? 100) },
                (_, i) => (
                  <option key={i + 1}>{i + 1}</option>
                )
              )}
            </select>
          </label>
          {t("goldenHour.note")}
        </div>
        {data.openings.map((o) => (
          <div key={o.tableId + o.time} className={styles.row}>
            <strong>{o.table}</strong> {time(o.time)} – {time(o.end)} · {o.experience.name} ·{" "}
            {money(o.experience.spend * size)}
          </div>
        ))}
        <strong>{t("goldenHour.range", { date })}</strong>
        {data.history.map((h, i) => (
          <p key={i}>
            {h.name} · {t("goldenHour.stats", { ...h, amount: money(h.revenue) })}{" "}
            {h.delayed || h.completed > h.onTime
              ? t("goldenHour.review")
              : h.completed
                ? t("goldenHour.more")
                : t("goldenHour.wait")}
          </p>
        ))}
      </details>
      {renderGrid?.(show ? data.openings : undefined)}
    </>
  );
}
