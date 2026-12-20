import { useTranslation } from "react-i18next";
import { useState } from "react";
import { experiencesSchema, type Experience, type Venue } from "@mbe/types";
import { Card, Button } from "@mattbutlerengineering/rialto";
import { useVenue } from "../../contexts/VenueContext.js";
import { useUpdateVenue } from "../../hooks/useVenues.js";
import { useVenueTeam } from "../../hooks/useVenueTeam.js";
import styles from "./golden-hour.module.css";
export function ExperienceSettings() {
  const { selectedVenue: venue, selectedVenueId } = useVenue();
  const team = useVenueTeam({ venueId: selectedVenueId });
  return venue && team.data?.viewerRole === "manager" ? (
    <Editor key={venue.id} venue={venue} />
  ) : null;
}
function Editor({ venue }: { venue: Venue }) {
  const { t } = useTranslation();
  const [items, setItems] = useState<Experience[]>(venue.settings?.goldenHourExperiences ?? []);
  const [message, setMessage] = useState("");
  const update = useUpdateVenue();
  const fields = {
    name: t("goldenHour.name"),
    durationMinutes: t("goldenHour.minutes"),
    minPartySize: t("goldenHour.min"),
    maxPartySize: t("goldenHour.max"),
    from: t("goldenHour.from"),
    until: t("goldenHour.until"),
    spend: t("goldenHour.spend"),
  };
  return (
    <Card title={t("goldenHour.title")}>
      <p>{t("goldenHour.intro")}</p>
      <form
        onChange={() => setMessage("")}
        onSubmit={async (event) => {
          event.preventDefault();
          const parsed = experiencesSchema.safeParse(items);
          if (
            !parsed.success ||
            items.some(
              (e) =>
                e.minPartySize > e.maxPartySize ||
                Date.parse("2000-01-01T" + e.until + "Z") -
                  Date.parse("2000-01-01T" + e.from + "Z") <
                  e.durationMinutes * 60000
            )
          ) {
            setMessage(t("goldenHour.invalid"));
            return;
          }
          try {
            await update.mutateAsync({
              venueId: venue.id,
              data: { settings: { ...venue.settings, goldenHourExperiences: parsed.data } },
            });
            setMessage(t("goldenHour.saved"));
          } catch {
            setMessage(t("goldenHour.failed"));
          }
        }}
      >
        {items.map((item, i) => (
          <fieldset className={styles.row} key={item.id}>
            <legend>{t("goldenHour.item", { number: i + 1 })}</legend>
            {(Object.keys(fields) as (keyof typeof fields)[]).map((key) => (
              <label key={key}>
                {fields[key]}
                <input
                  required
                  type={key === "name" ? "text" : typeof item[key] === "number" ? "number" : "time"}
                  step={key === "spend" ? 0.01 : undefined}
                  value={item[key]}
                  onChange={(event) =>
                    setItems(
                      items.map((other) =>
                        other === item
                          ? {
                              ...item,
                              [key]:
                                typeof item[key] === "number"
                                  ? Number(event.target.value)
                                  : event.target.value,
                            }
                          : other
                      )
                    )
                  }
                />
              </label>
            ))}
            <Button
              variant="ghost"
              type="button"
              onClick={() => setItems(items.filter((other) => other !== item))}
            >
              {t("goldenHour.remove")}
            </Button>
          </fieldset>
        ))}
        <div className={styles.row}>
          <Button
            variant="secondary"
            type="button"
            disabled={items.length >= 8}
            onClick={() =>
              setItems([
                ...items,
                {
                  id: crypto.randomUUID(),
                  name: t("goldenHour.example"),
                  durationMinutes: 75,
                  minPartySize: 1,
                  maxPartySize: 4,
                  from: "17:00",
                  until: "19:30",
                  spend: 45,
                },
              ])
            }
          >
            {t("goldenHour.add")}
          </Button>
          <Button type="submit" disabled={update.isPending}>
            {t("goldenHour.save")}
          </Button>
        </div>
        <span role="status">{message}</span>
      </form>
    </Card>
  );
}
