import type { TFunction } from "i18next";
import type { LayerV2 } from "@mbe/availability";
import type { AvailabilityBlock, DateException } from "@mbe/types";
import type { VenueFormat } from "../../hooks/useVenueFormat.js";
import { closureEndText, minuteText } from "./closure-band.js";

const K = "availability.drawer.layer";

export interface DayLayerContext {
  readonly dateExceptions?: readonly DateException[];
  readonly availabilityBlocks?: readonly AvailabilityBlock[];
  readonly sectionNames?: ReadonlyMap<string, string>;
  readonly format: VenueFormat;
  readonly t: TFunction;
}

export interface DayLayerText {
  readonly label: string;
  readonly effect: string;
}

function hoursText(services: LayerV2["services"], { t, format }: DayLayerContext): string {
  if (!services?.length) return t("availability.calendar.dayLabel.closed");
  return services
    .map((service) =>
      t(`${K}.serviceHours`, {
        name: service.name,
        from: minuteText(service.opensAt, t, format),
        to: minuteText(service.closesAt, t, format),
      })
    )
    .join(", ");
}

function exceptionText(layer: LayerV2, rule: DateException, ctx: DayLayerContext): DayLayerText {
  const { t } = ctx;
  if (rule.kind === "closed") {
    return { label: t("availabilitySpecial.kind.closure"), effect: t(`${K}.allDay`) };
  }
  if (rule.kind === "different_hours" && rule.pacingCap != null && rule.services == null) {
    const label =
      rule.source === "tonight" ? t(`${K}.tonight`) : t("availabilitySpecial.kind.specialHours");
    return { label, effect: t(`${K}.pacing`, { count: rule.pacingCap }) };
  }
  const effect = hoursText(layer.services, ctx);
  return rule.kind === "use_schedule" && layer.subject !== undefined
    ? { label: t(`${K}.useSchedule`, { name: layer.subject }), effect }
    : { label: t("availabilitySpecial.kind.specialHours"), effect };
}

function blockLabel(layer: LayerV2, rule: AvailabilityBlock, ctx: DayLayerContext): string {
  const { t, format, sectionNames } = ctx;
  switch (rule.targetKind) {
    case "venue":
      return t("availabilitySpecial.kind.closure");
    case "service":
      return t(`${K}.serviceClosed`, { name: layer.subject ?? t(`${K}.serviceFallback`) });
    case "channel": {
      const types = rule.channels.map((channel) => t(`${K}.bookingType.${channel}`));
      return t(`${K}.bookingClosed`, {
        types: new Intl.ListFormat(format.locale, { type: "conjunction" }).format(types),
      });
    }
    case "section": {
      const name = sectionNames?.get(rule.sectionId);
      return name === undefined
        ? t("availabilityHub.hub.closures.what.section")
        : t(`${K}.sectionClosed`, { name });
    }
    case "table":
      return t(`${K}.tablesBlocked`);
  }
}

function blockEffect(rule: AvailabilityBlock, { t, format }: DayLayerContext): string {
  return rule.window
    ? t(`${K}.window`, {
        from: minuteText(rule.window.from, t, format),
        to: closureEndText(rule.window.to, t, format),
      })
    : t(`${K}.allDay`);
}

/**
 * One rule of the "Why this day" list in the viewer's language. The engine words its layers in
 * English for the assistant; the screen words them from the rule itself, and falls back to the
 * engine's words only for a rule it was not given.
 */
export function dayLayerText(layer: LayerV2, ctx: DayLayerContext): DayLayerText {
  if (layer.kind === "weekly_schedule") {
    return { label: layer.label, effect: hoursText(layer.services, ctx) };
  }
  if (layer.kind === "date_exception") {
    const rule = ctx.dateExceptions?.find((candidate) => candidate.id === layer.id);
    return rule ? exceptionText(layer, rule, ctx) : layer;
  }
  const rule = ctx.availabilityBlocks?.find((candidate) => candidate.id === layer.id);
  return rule ? { label: blockLabel(layer, rule, ctx), effect: blockEffect(rule, ctx) } : layer;
}
