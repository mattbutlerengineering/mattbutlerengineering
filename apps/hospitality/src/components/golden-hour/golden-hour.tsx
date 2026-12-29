import { useTranslation } from "react-i18next";
import { useState } from "react";
import { Button, Select } from "@mattbutlerengineering/rialto";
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
  const { data, error, isPlaceholderData } = useQuery({
    queryKey: ["golden-hour", venue.id, date, size, live, venue.settings?.goldenHourExperiences],
    // The size travels with its answer, so covers and prices match the tables being shown.
    queryFn: async () => ({
      ...(await api.availability.goldenHour(venue.id, date, size, live)),
      size,
    }),
    placeholderData: (previous, query) => (query?.queryKey[2] === date ? previous : undefined),
    refetchInterval: live ? 15000 : 60000,
  });
  const failure = error && <span role="status">{t("goldenHour.error")}</span>;

  if (now)
    return failure || data?.commitments.length ? (
      <aside className={styles.panel} aria-live="polite">
        {failure}
        {data?.commitments.map((c) => {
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
  // Once open, the panel stays while another size loads or fails, so its picker does too.
  const panel = (data || show) && (
    <details open={show} onToggle={(e) => setShow(e.currentTarget.open)} className={styles.panel}>
      <summary>
        {data
          ? t("goldenHour.summary", {
              openings: data.openings.length,
              covers: data.openings.length * data.size,
              amount: money(
                data.openings.reduce((sum, o) => sum + data.size * o.experience.spend, 0)
              ),
            })
          : t("goldenHour.title")}
      </summary>
      <div className={styles.row}>
        <Select
          label={t("goldenHour.size")}
          value={String(size)}
          onChange={(next) => setSize(Number(next))}
          options={Array.from(
            { length: Math.min(100, venue.settings?.maxPartySize ?? 100) },
            (_, i) => ({ value: String(i + 1), label: String(i + 1) })
          )}
        />
        {t("goldenHour.note")}
      </div>
      {data?.openings.map((o) => (
        <div key={o.tableId + o.time} className={styles.row}>
          <strong>{o.table}</strong> {time(o.time)} – {time(o.end)} · {o.experience.name} ·{" "}
          {money(o.experience.spend * data.size)}
        </div>
      ))}
      {data && <strong>{t("goldenHour.range", { date })}</strong>}
      {data?.history.map((h, i) => (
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
  );
  return (
    <>
      {failure}
      {panel}
      {renderGrid?.(show && !isPlaceholderData ? data?.openings : undefined)}
    </>
  );
}
