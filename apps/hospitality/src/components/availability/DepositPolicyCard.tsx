import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Button,
  Card,
  Input,
  SegmentedControl,
  Stack,
  Text,
  Toggle,
  useToast,
} from "@mattbutlerengineering/rialto";
import {
  MAX_DEPOSIT_AMOUNT_CENTS,
  type DepositType,
  type UpdateVenueRequest,
  type Venue,
} from "@mbe/types";
import { useVenue } from "../../contexts/VenueContext.js";
import { useUpdateVenue } from "../../hooks/useVenues.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { currencyMinorUnits, majorToMinorUnits } from "../../utils/format.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import styles from "./DepositPolicyCard.module.css";

export interface DepositPolicyCardProps {
  /** Notifies a parent leave-guard when this card has unsaved changes. */
  readonly onDirtyChange?: (dirty: boolean) => void;
}

interface DepositPolicyDraft {
  depositEnabled: boolean;
  depositType: DepositType;
  /** Major currency units as text (e.g. "25", "2500" for JPY, "2.500" for KWD). */
  amountText: string;
  freeCancellationHoursText: string;
  lateCancellationFeePercentText: string;
  noShowFeePercentText: string;
}

type PresetId = "no_deposit" | "standard_peak" | "flat_hold";

const MIN_DEPOSIT_MINOR_UNITS = 100;
const STANDARD_PEAK_MINOR_UNITS = 2500;
const FLAT_HOLD_MINOR_UNITS = 5000;

function minorUnitsToMajorText(
  minor: number | null | undefined,
  currency: string,
  fallbackMinor: number
): string {
  const decimals = currencyMinorUnits(currency);
  const value = minor ?? fallbackMinor;
  const major = value / 10 ** decimals;
  return Number.isInteger(major) ? String(major) : major.toFixed(decimals);
}

/**
 * Parses a major-unit string into integer minor units for `currency`, rejecting
 * inputs with more fractional digits than `currencyMinorUnits(currency)` instead
 * of silently rounding.
 */
function parseMajorTextToMinorUnits(text: string, currency: string): number | null {
  const decimals = currencyMinorUnits(currency);
  const fractionGroup = decimals > 0 ? `(?:\\.(\\d{1,${decimals}}))?` : "";
  const match = new RegExp(`^(\\d+)${fractionGroup}$`).exec(text.trim());
  if (!match) return null;
  const [, whole, fraction] = match;
  const minor = majorToMinorUnits(Number(fraction ? `${whole}.${fraction}` : whole), currency);
  if (!Number.isSafeInteger(minor) || minor < 0 || minor > MAX_DEPOSIT_AMOUNT_CENTS) return null;
  return minor;
}

function buildPresets(currency: string): Record<PresetId, DepositPolicyDraft> {
  return {
    no_deposit: {
      depositEnabled: false,
      depositType: "per_person",
      amountText: minorUnitsToMajorText(
        STANDARD_PEAK_MINOR_UNITS,
        currency,
        STANDARD_PEAK_MINOR_UNITS
      ),
      freeCancellationHoursText: "24",
      lateCancellationFeePercentText: "50",
      noShowFeePercentText: "100",
    },
    standard_peak: {
      depositEnabled: true,
      depositType: "per_person",
      amountText: minorUnitsToMajorText(
        STANDARD_PEAK_MINOR_UNITS,
        currency,
        STANDARD_PEAK_MINOR_UNITS
      ),
      freeCancellationHoursText: "24",
      lateCancellationFeePercentText: "50",
      noShowFeePercentText: "100",
    },
    flat_hold: {
      depositEnabled: true,
      depositType: "flat",
      amountText: minorUnitsToMajorText(FLAT_HOLD_MINOR_UNITS, currency, FLAT_HOLD_MINOR_UNITS),
      freeCancellationHoursText: "24",
      lateCancellationFeePercentText: "100",
      noShowFeePercentText: "100",
    },
  };
}

function parseIntInRange(text: string, min: number, max: number): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (parsed < min || parsed > max) return null;
  return parsed;
}

function toDraft(venue: Venue | null | undefined, currency: string): DepositPolicyDraft {
  return {
    depositEnabled: venue?.depositEnabled ?? false,
    depositType: venue?.depositType ?? "per_person",
    amountText: minorUnitsToMajorText(
      venue?.depositAmountCents,
      currency,
      STANDARD_PEAK_MINOR_UNITS
    ),
    freeCancellationHoursText: String(venue?.freeCancellationHours ?? 24),
    lateCancellationFeePercentText: String(venue?.lateCancellationFeePercent ?? 50),
    noShowFeePercentText: String(venue?.noShowFeePercent ?? 100),
  };
}

function draftsEqual(a: DepositPolicyDraft, b: DepositPolicyDraft): boolean {
  return (
    a.depositEnabled === b.depositEnabled &&
    a.depositType === b.depositType &&
    a.amountText.trim() === b.amountText.trim() &&
    a.freeCancellationHoursText.trim() === b.freeCancellationHoursText.trim() &&
    a.lateCancellationFeePercentText.trim() === b.lateCancellationFeePercentText.trim() &&
    a.noShowFeePercentText.trim() === b.noShowFeePercentText.trim()
  );
}

function activePresetOf(
  draft: DepositPolicyDraft,
  presets: Record<PresetId, DepositPolicyDraft>
): PresetId | null {
  if (!draft.depositEnabled) return "no_deposit";
  if (draftsEqual(draft, presets.standard_peak)) return "standard_peak";
  if (draftsEqual(draft, presets.flat_hold)) return "flat_hold";
  return null;
}

/**
 * Operator configuration card for venue deposits & no-show protection (#12868).
 * Supports one-click smart presets, custom deposit/cancellation rules, and a
 * live preview of the guest-facing policy sentence.
 */
export function DepositPolicyCard({ onDirtyChange }: DepositPolicyCardProps = {}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { selectedVenue, selectedVenueId } = useVenue();
  const update = useUpdateVenue();
  const currencyCode = selectedVenue?.currencyCode ?? "USD";
  const decimals = currencyMinorUnits(currencyCode);
  const { formatMoney } = useVenueFormat({
    ianaTimezone: selectedVenue?.ianaTimezone ?? "",
    currencyCode,
  });

  const [saved, setSaved] = useState<DepositPolicyDraft>(() =>
    toDraft(selectedVenue, currencyCode)
  );
  const [draft, setDraft] = useState<DepositPolicyDraft>(saved);
  const [saveError, setSaveError] = useState<string | null>(null);
  const savingRef = useRef(false);

  if (!selectedVenueId) return null;

  const presets = buildPresets(currencyCode);
  const amountCents = parseMajorTextToMinorUnits(draft.amountText, currencyCode);
  const freeHours = parseIntInRange(draft.freeCancellationHoursText, 0, 168);
  const latePercent = parseIntInRange(draft.lateCancellationFeePercentText, 0, 100);
  const noShowPercent = parseIntInRange(draft.noShowFeePercentText, 0, 100);

  const amountInvalid =
    draft.depositEnabled && (amountCents === null || amountCents < MIN_DEPOSIT_MINOR_UNITS);
  const hoursInvalid = draft.depositEnabled && freeHours === null;
  const lateInvalid = draft.depositEnabled && latePercent === null;
  const noShowInvalid = draft.depositEnabled && noShowPercent === null;
  const hasInvalid = amountInvalid || hoursInvalid || lateInvalid || noShowInvalid;
  const dirty = !draftsEqual(draft, saved);
  const activePreset = activePresetOf(draft, presets);

  const updateDraft = (next: DepositPolicyDraft) => {
    setDraft(next);
    setSaveError(null);
    onDirtyChange?.(!draftsEqual(next, saved));
  };

  const applyPreset = (id: PresetId) => {
    const preset = presets[id];
    if (id === "no_deposit") {
      updateDraft({ ...draft, depositEnabled: false });
      return;
    }
    updateDraft({ ...preset });
  };

  const handleSave = async () => {
    if (!selectedVenueId || hasInvalid || savingRef.current) return;
    savingRef.current = true;
    setSaveError(null);

    const data: UpdateVenueRequest = draft.depositEnabled
      ? {
          depositEnabled: true,
          depositType: draft.depositType,
          depositAmountCents: amountCents ?? STANDARD_PEAK_MINOR_UNITS,
          freeCancellationHours: freeHours ?? 24,
          lateCancellationFeePercent: latePercent ?? 50,
          noShowFeePercent: noShowPercent ?? 100,
        }
      : {
          depositEnabled: false,
        };

    try {
      await update.mutateAsync({ venueId: selectedVenueId, data });
      setSaved(draft);
      onDirtyChange?.(false);
      toast({ title: t("availability.depositPolicy.saved"), variant: "success" });
    } catch (error) {
      setSaveError(describeApiError(error).detail);
    } finally {
      savingRef.current = false;
    }
  };

  const previewText = (() => {
    if (!draft.depositEnabled) return t("availability.depositPolicy.previewDisabled");
    const displayAmount = formatMoney(amountCents ?? 0);
    const hours = freeHours ?? 0;
    const late = latePercent ?? 0;
    const noShow = noShowPercent ?? 0;
    if (hours === 0) {
      return t(
        draft.depositType === "per_person"
          ? "availability.depositPolicy.previewPerPersonNoFree"
          : "availability.depositPolicy.previewFlatNoFree",
        { amount: displayAmount, latePercent: late, noShowPercent: noShow }
      );
    }
    return t(
      draft.depositType === "per_person"
        ? "availability.depositPolicy.previewPerPerson"
        : "availability.depositPolicy.previewFlat",
      { amount: displayAmount, hours, latePercent: late, noShowPercent: noShow }
    );
  })();

  const minDepositFormatted = formatMoney(MIN_DEPOSIT_MINOR_UNITS);
  const amountStep = decimals === 0 ? "1" : (1 / 10 ** decimals).toFixed(decimals);
  const minMajorText = minorUnitsToMajorText(
    MIN_DEPOSIT_MINOR_UNITS,
    currencyCode,
    MIN_DEPOSIT_MINOR_UNITS
  );

  return (
    <Card
      title={t("availability.depositPolicy.title")}
      subtitle={t("availability.depositPolicy.description")}
      data-testid="deposit-policy-card"
    >
      <Stack gap="md">
        {saveError && (
          <Alert variant="error" title={t("availability.depositPolicy.saveError")}>
            {saveError}
          </Alert>
        )}

        <div className={styles.fieldGroup}>
          <Text variant="label">{t("availability.depositPolicy.presetsLabel")}</Text>
          <div
            className={styles.presets}
            role="group"
            aria-label={t("availability.depositPolicy.presetsLabel")}
          >
            {(
              [
                {
                  id: "no_deposit" as const,
                  title: t("availability.depositPolicy.presets.noDeposit"),
                  summary: t("availability.depositPolicy.presets.noDepositSummary"),
                },
                {
                  id: "standard_peak" as const,
                  title: t("availability.depositPolicy.presets.standardPeak"),
                  summary: t("availability.depositPolicy.presets.standardPeakSummary", {
                    amount: formatMoney(STANDARD_PEAK_MINOR_UNITS),
                  }),
                },
                {
                  id: "flat_hold" as const,
                  title: t("availability.depositPolicy.presets.flatHold"),
                  summary: t("availability.depositPolicy.presets.flatHoldSummary", {
                    amount: formatMoney(FLAT_HOLD_MINOR_UNITS),
                  }),
                },
              ] as const
            ).map((preset) => {
              const descId = `deposit-preset-desc-${preset.id}`;
              return (
                <Button
                  key={preset.id}
                  type="button"
                  variant="secondary"
                  aria-label={preset.title}
                  aria-describedby={descId}
                  aria-pressed={activePreset === preset.id}
                  className={[
                    styles.presetButton,
                    activePreset === preset.id ? styles.presetButtonActive : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => applyPreset(preset.id)}
                >
                  <Stack gap="xs" className={styles.presetContent}>
                    <Text variant="label" as="span">
                      {preset.title}
                    </Text>
                    <Text id={descId} variant="caption" color="secondary" as="span">
                      {preset.summary}
                    </Text>
                  </Stack>
                </Button>
              );
            })}
          </div>
        </div>

        <Toggle
          label={t("availability.depositPolicy.enableLabel")}
          checked={draft.depositEnabled}
          onCheckedChange={(checked) => updateDraft({ ...draft, depositEnabled: checked })}
        />

        {draft.depositEnabled && (
          <Stack gap="md">
            <div className={styles.fieldGroup}>
              <Text variant="label" id="deposit-type-label">
                {t("availability.depositPolicy.depositType")}
              </Text>
              <SegmentedControl
                aria-labelledby="deposit-type-label"
                value={draft.depositType}
                onChange={(value) => updateDraft({ ...draft, depositType: value as DepositType })}
                segments={[
                  { id: "per_person", label: t("availability.depositPolicy.typePerPerson") },
                  { id: "flat", label: t("availability.depositPolicy.typeFlat") },
                ]}
              />
            </div>

            <div className={styles.fieldGrid}>
              <Input
                type="number"
                inputMode={decimals === 0 ? "numeric" : "decimal"}
                step={amountStep}
                min={minMajorText}
                label={t("availability.depositPolicy.amount", { currency: currencyCode })}
                value={draft.amountText}
                error={amountInvalid}
                hint={
                  amountInvalid
                    ? t("availability.depositPolicy.invalid.amount", { min: minDepositFormatted })
                    : t("availability.depositPolicy.amountHint", { min: minDepositFormatted })
                }
                onChange={(e) => updateDraft({ ...draft, amountText: e.target.value })}
              />

              <Input
                type="number"
                inputMode="numeric"
                min="0"
                max="168"
                label={t("availability.depositPolicy.freeCancellationHours")}
                value={draft.freeCancellationHoursText}
                error={hoursInvalid}
                hint={
                  hoursInvalid
                    ? t("availability.depositPolicy.invalid.freeCancellationHours")
                    : t("availability.depositPolicy.freeCancellationHoursHint")
                }
                onChange={(e) =>
                  updateDraft({ ...draft, freeCancellationHoursText: e.target.value })
                }
              />

              <Input
                type="number"
                inputMode="numeric"
                min="0"
                max="100"
                label={t("availability.depositPolicy.lateCancellationFeePercent")}
                value={draft.lateCancellationFeePercentText}
                error={lateInvalid}
                hint={
                  lateInvalid
                    ? t("availability.depositPolicy.invalid.lateCancellationFeePercent")
                    : t("availability.depositPolicy.lateCancellationFeePercentHint")
                }
                onChange={(e) =>
                  updateDraft({ ...draft, lateCancellationFeePercentText: e.target.value })
                }
              />

              <Input
                type="number"
                inputMode="numeric"
                min="0"
                max="100"
                label={t("availability.depositPolicy.noShowFeePercent")}
                value={draft.noShowFeePercentText}
                error={noShowInvalid}
                hint={
                  noShowInvalid
                    ? t("availability.depositPolicy.invalid.noShowFeePercent")
                    : t("availability.depositPolicy.noShowFeePercentHint")
                }
                onChange={(e) => updateDraft({ ...draft, noShowFeePercentText: e.target.value })}
              />
            </div>
          </Stack>
        )}

        <div className={styles.preview} data-testid="deposit-policy-preview">
          <Text variant="label">{t("availability.depositPolicy.previewHeading")}</Text>
          <Text variant="caption" color="secondary">
            {previewText}
          </Text>
        </div>

        <div className={styles.actions}>
          <Button
            variant="primary"
            disabled={!dirty || hasInvalid}
            isLoading={update.isPending}
            onClick={() => void handleSave()}
          >
            {t("availability.depositPolicy.save")}
          </Button>
        </div>
      </Stack>
    </Card>
  );
}
