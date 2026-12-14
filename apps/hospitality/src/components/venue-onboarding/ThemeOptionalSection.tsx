import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Stack, Text } from "@mattbutlerengineering/rialto";
import { VenueThemeSchema, type VenueTheme } from "@mbe/types/schemas";
import {
  checkThemeContrast,
  deriveAccentHover,
  nearestReadableAccent,
} from "../../lib/venue-theme.js";
import { ColorSwatch } from "../venue-theme/ColorSwatch.js";
import { ThemePreview } from "../venue-theme/ThemePreview.js";

interface ThemeOptionalSectionProps {
  readonly theme: VenueTheme | null;
  readonly onChange: (theme: VenueTheme | null) => void;
}

/**
 * The wizard's optional brand colour. The venue does not exist yet, so the website lookup
 * (which needs a venue id) is not offered here; the owner types a colour, or leaves it blank.
 * Only a readable palette is reported upward, so Launch can write it without a second check.
 */
export function ThemeOptionalSection({ theme, onChange }: ThemeOptionalSectionProps) {
  const { t } = useTranslation();
  const [accent, setAccent] = useState(theme?.accent ?? "");

  const candidate = VenueThemeSchema.safeParse({
    accent,
    accentHover: VenueThemeSchema.shape.accent.safeParse(accent).success
      ? deriveAccentHover(accent)
      : "",
    source: "manual",
  });
  const draft = candidate.success ? candidate.data : null;
  const unreadable = draft !== null && !checkThemeContrast(draft).ok;
  const readable = draft && unreadable ? nearestReadableAccent(draft) : null;

  const edit = (value: string) => {
    setAccent(value);
    const parsed = VenueThemeSchema.safeParse({
      accent: value,
      accentHover: VenueThemeSchema.shape.accent.safeParse(value).success
        ? deriveAccentHover(value)
        : "",
      source: "manual",
    });
    onChange(parsed.success && checkThemeContrast(parsed.data).ok ? parsed.data : null);
  };

  const useReadable = () => {
    if (!readable) return;
    setAccent(readable.accent);
    onChange({ ...readable, source: "manual" });
  };

  return (
    <Stack gap="md">
      <Text variant="label">{t("onboarding.theme.heading")}</Text>
      <Text variant="caption" color="secondary">
        {t("onboarding.theme.intro")}
      </Text>
      <ColorSwatch
        label={t("venueTheme.accent")}
        value={accent}
        onChange={edit}
        error={accent !== "" && draft === null}
      />
      <ThemePreview theme={draft && !unreadable ? draft : null} />
      {unreadable && (
        <Alert variant="error" title={t("alertTitle.contrastLow")}>
          {t("venueTheme.contrastFailed")}
        </Alert>
      )}
      {readable && (
        <Button variant="secondary" onClick={useReadable}>
          {t("venueTheme.useReadable", { hex: readable.accent })}
        </Button>
      )}
    </Stack>
  );
}
