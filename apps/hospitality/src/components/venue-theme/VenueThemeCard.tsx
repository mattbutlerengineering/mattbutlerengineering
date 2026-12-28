import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Button,
  Card,
  ImageUpload,
  Input,
  Stack,
  Text,
} from "@mattbutlerengineering/rialto";
import type { Venue } from "@mbe/types";
import { VenueThemeSchema, type VenueTheme } from "@mbe/types/schemas";
import { useOptionalVenue } from "../../contexts/venue-context-object.js";
import { useUpdateVenue } from "../../hooks/useVenues.js";
import { useIsManager } from "../../hooks/useIsManager.js";
import { useApiClient } from "../../hooks/useApiClient.js";
import {
  checkThemeContrast,
  deriveAccentHover,
  nearestReadableAccent,
  paletteToTheme,
} from "../../lib/venue-theme.js";
import {
  ACCEPTED_LOGO_TYPES,
  MAX_LOGO_BYTES,
  readLogoPalette,
  type LogoPaletteFailure,
} from "../../lib/logo-palette-canvas.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { ColorSwatch } from "./ColorSwatch.js";
import { ThemePreview } from "./ThemePreview.js";
import styles from "./venue-theme.module.css";

const LOGO_FAILURE_KEYS = {
  "unsupported-type": "venueTheme.logoUnsupportedType",
  "too-large": "venueTheme.logoTooLarge",
  "decode-failed": "venueTheme.logoDecodeFailed",
} as const satisfies Record<LogoPaletteFailure, string>;

export function VenueThemeCard() {
  const venue = useOptionalVenue()?.selectedVenue ?? null;
  if (!venue) return null;
  return <VenueThemeEditor key={venue.id} venue={venue} />;
}

function VenueThemeEditor({ venue }: { venue: Venue }) {
  const isManager = useIsManager();
  const { t } = useTranslation();
  const update = useUpdateVenue();
  const saved = VenueThemeSchema.safeParse(venue.settings?.["theme"]);
  const [accent, setAccent] = useState(saved.success ? saved.data.accent : "");
  const [accentHover, setAccentHover] = useState(saved.success ? saved.data.accentHover : "");
  const [source, setSource] = useState<VenueTheme["source"]>(
    saved.success ? saved.data.source : "manual"
  );
  const [logoError, setLogoError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const api = useApiClient();
  const [siteUrl, setSiteUrl] = useState("");
  const [candidates, setCandidates] = useState<string[]>([]);
  const [siteError, setSiteError] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const requestId = useRef(0);
  const saving = useRef(false);

  const parsed = VenueThemeSchema.safeParse({ accent, accentHover, source });
  const theme: VenueTheme | null = parsed.success ? parsed.data : null;
  const contrast = theme ? checkThemeContrast(theme) : null;
  const unreadable = contrast !== null && !contrast.ok;

  /** A colour the operator typed is theirs, whatever the logo said. */
  const editAccent = (value: string) => {
    setAccent(value);
    setSource("manual");
  };
  const editAccentHover = (value: string) => {
    setAccentHover(value);
    setSource("manual");
  };

  /**
   * The logo is read in this browser and thrown away; only the palette it
   * yields reaches state, and only a readable palette can then be saved.
   */
  const extractFromLogo = async (file: File | null) => {
    setLogoError(null);
    if (!file) return;
    const result = await readLogoPalette(file);
    if (!result.ok) {
      setLogoError(t(LOGO_FAILURE_KEYS[result.reason]));
      return;
    }
    const extracted = paletteToTheme(result.palette);
    if (!extracted) {
      setLogoError(t("venueTheme.logoNoColours"));
      return;
    }
    setAccent(extracted.accent);
    setAccentHover(extracted.accentHover);
    setSource(extracted.source);
  };

  /** Editing the URL orphans any request in flight: its answer is for a different site. */
  const editSiteUrl = (value: string) => {
    requestId.current += 1;
    setFinding(false);
    setCandidates([]);
    setSiteError(null);
    setSiteUrl(value);
  };

  const findBrand = async () => {
    const id = ++requestId.current;
    setSiteError(null);
    setCandidates([]);
    setFinding(true);
    try {
      const result = await api.venues.extractTheme(venue.id, siteUrl.trim());
      if (id !== requestId.current) return;
      setCandidates(result.colors.map((c) => c.hex));
      if (result.colors.length === 0) setSiteError(t("venueTheme.siteNoColours"));
    } catch (err) {
      if (id !== requestId.current) return;
      setSiteError(
        describeApiError(err).category === "rateLimited"
          ? t("venueTheme.siteRateLimited")
          : t("venueTheme.siteFailed")
      );
    } finally {
      if (id === requestId.current) setFinding(false);
    }
  };

  const pickCandidate = (hex: string) => {
    setAccent(hex);
    setAccentHover(deriveAccentHover(hex));
    setSource("extracted");
  };

  const readable = theme && unreadable ? nearestReadableAccent(theme) : null;
  const useReadable = () => {
    if (!readable) return;
    setAccent(readable.accent);
    setAccentHover(readable.accentHover);
  };

  const save = async () => {
    if (!theme || unreadable || saving.current) return;
    saving.current = true;
    setError(null);
    try {
      await update.mutateAsync({
        venueId: venue.id,
        data: { settingsPatch: { theme } },
      });
    } catch (err) {
      setError(describeApiError(err).detail);
    } finally {
      saving.current = false;
    }
  };

  // Saving a venue is Manager-only in the API.
  if (!isManager) return null;

  return (
    <Card title={t("venueTheme.title")}>
      <Stack gap="md">
        <Text variant="caption" color="secondary">
          {t("venueTheme.description")}
        </Text>
        <Input
          label={t("venueTheme.siteLabel")}
          type="url"
          value={siteUrl}
          onChange={(e) => editSiteUrl(e.target.value)}
        />
        <Button
          variant="secondary"
          onClick={() => void findBrand()}
          disabled={finding || siteUrl.trim() === ""}
        >
          {t("venueTheme.siteFind")}
        </Button>
        {siteError && (
          <Alert variant="warning" title={t("alertTitle.siteReadFailed")}>
            {siteError}
          </Alert>
        )}
        {candidates.length > 0 && (
          <div
            role="group"
            aria-label={t("venueTheme.siteCandidates")}
            className={styles.candidates}
          >
            {candidates.map((hex) => (
              <Button
                key={hex}
                type="button"
                className={styles.candidate}
                style={{ background: hex }}
                aria-label={t("venueTheme.siteUse", { hex })}
                aria-pressed={accent === hex}
                onClick={() => pickCandidate(hex)}
              />
            ))}
          </div>
        )}
        <ImageUpload
          size="sm"
          label={t("venueTheme.logoLabel")}
          hint={t("venueTheme.logoHint")}
          accept={ACCEPTED_LOGO_TYPES.join(",")}
          maxSize={MAX_LOGO_BYTES}
          onChange={(file) => void extractFromLogo(file)}
          onValidationError={setLogoError}
        />
        {logoError && (
          <Alert variant="error" title={t("alertTitle.logoRejected")}>
            {logoError}
          </Alert>
        )}
        <ColorSwatch
          label={t("venueTheme.accent")}
          value={accent}
          onChange={editAccent}
          error={accent !== "" && !VenueThemeSchema.shape.accent.safeParse(accent).success}
        />
        <ColorSwatch
          label={t("venueTheme.accentHover")}
          value={accentHover}
          onChange={editAccentHover}
          error={
            accentHover !== "" && !VenueThemeSchema.shape.accentHover.safeParse(accentHover).success
          }
        />
        <ThemePreview theme={theme} />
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
        {error && (
          <Alert variant="error" title={t("alertTitle.saveFailed")}>
            {error}
          </Alert>
        )}
        <Button
          variant="primary"
          onClick={save}
          disabled={!theme || unreadable || update.isPending}
        >
          {t("venueTheme.save")}
        </Button>
      </Stack>
    </Card>
  );
}
