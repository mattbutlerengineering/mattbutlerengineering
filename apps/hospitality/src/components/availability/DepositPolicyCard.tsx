import { useState } from "react";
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
import type { DepositType, UpdateVenueRequest, Venue } from "@mbe/types";
import { useVenue } from "../../contexts/VenueContext.js";
import { useUpdateVenue } from "../../hooks/useVenues.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import styles from "./DepositPolicyCard.module.css";

interface DepositPolicyDraft {
  depositEnabled: boolean;
  depositType: DepositType;
  /** Major currency units as text (e.g. "25" or "19.50"). */
  amountText: string;
  freeCancellationHoursText: string;
  lateCancellationFeePercentText: string;
  noShowFeePercentText: string;
}

type PresetId = "no_deposit" | "standard_peak" | "flat_hold";

const PRESETS: Record<PresetId, DepositPolicyDraft> = {
  no_deposit: {
    depositEnabled: false,
    depositType: "per_person",
    amountText: "25",
    freeCancellationHoursText: "24",
    lateCancellationFeePercentText: "50",
    noShowFeePercentText: "100",
  },
  standard_peak: {
    depositEnabled: true,
    depositType: "per_person",
    amountText: "25",
    freeCancellationHoursText: "24",
    lateCancellationFeePercentText: "50",
    noShowFeePercentText: "100",
  },
  flat_hold: {
    depositEnabled: true,
    depositType: "flat",
    amountText: "50",
    freeCancellationHoursText: "24",
    lateCancellationFeePercentText: "100",
    noShowFeePercentText: "100",
  },
};

function centsToMajorText(cents: number | null | undefined, fallback = "25"): string {
  if (cents == null) return fallback;
  const major = cents / 100;
  return Number.isInteger(major) ? String(major) : major.toFixed(2);
}

function majorTextToCents(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed * 100);
}

function parseIntInRange(text: string, min: number, max: number): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (parsed < min || parsed > max) return null;
  return parsed;
}

function toDraft(venue: Venue | null | undefined): DepositPolicyDraft {
  return {
    depositEnabled: venue?.depositEnabled ?? false,
    depositType: venue?.depositType ?? "per_person",
    amountText: centsToMajorText(venue?.depositAmountCents, "25"),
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

function activePresetOf(draft: DepositPolicyDraft): PresetId | null {
  if (!draft.depositEnabled) return "no_deposit";
  if (draftsEqual(draft, PRESETS.standard_peak)) return "standard_peak";
  if (draftsEqual(draft, PRESETS.flat_hold)) return "flat_hold";
  return null;
}

/**
 * Operator configuration card for venue deposits & no-show protection (#12868).
 * Supports one-click smart presets, custom deposit/cancellation rules, and a
 * live preview of the guest-facing policy sentence.
 */
export function DepositPolicyCard() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { selectedVenue, selectedVenueId } = useVenue();
  const update = useUpdateVenue();
  const currencyCode = selectedVenue?.currencyCode ?? "USD";
  const { formatMoney } = useVenueFormat({
    ianaTimezone: selectedVenue?.ianaTimezone ?? "",
    currencyCode,
  });

  const [saved, setSaved] = useState<DepositPolicyDraft>(() => toDraft(selectedVenue));
  const [draft, setDraft] = useState<DepositPolicyDraft>(saved);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSucceeded, setSaveSucceeded] = useState(false);

  if (!selectedVenueId) return null;

  const amountCents = majorTextToCents(draft.amountText);
  const freeHours = parseIntInRange(draft.freeCancellationHoursText, 0, 168);
  const latePercent = parseIntInRange(draft.lateCancellationFeePercentText, 0, 100);
  const noShowPercent = parseIntInRange(draft.noShowFeePercentText, 0, 100);

  const amountInvalid = draft.depositEnabled && (amountCents === null || amountCents < 100);
  const hoursInvalid = draft.depositEnabled && freeHours === null;
  const lateInvalid = draft.depositEnabled && latePercent === null;
  const noShowInvalid = draft.depositEnabled && noShowPercent === null;
  const hasInvalid = amountInvalid || hoursInvalid || lateInvalid || noShowInvalid;
  const dirty = !draftsEqual(draft, saved);
  const activePreset = activePresetOf(draft);

  const updateDraft = (next: DepositPolicyDraft) => {
    setDraft(next);
    setSaveError(null);
    setSaveSucceeded(false);
  };

  const applyPreset = (id: PresetId) => {
    const preset = PRESETS[id];
    if (id === "no_deposit") {
      updateDraft({ ...draft, depositEnabled: false });
      return;
    }
    updateDraft({ ...preset });
  };

  const handleSave = async () => {
    if (!selectedVenueId || hasInvalid) return;
    setSaveError(null);
    setSaveSucceeded(false);

    const data: UpdateVenueRequest = draft.depositEnabled
      ? {
          depositEnabled: true,
          depositType: draft.depositType,
          depositAmountCents: amountCents ?? 2500,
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
      setSaveSucceeded(true);
      toast({ title: t("availability.depositPolicy.saved"), variant: "success" });
    } catch (error) {
      setSaveError(describeApiError(error).detail);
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

  const minDepositFormatted = formatMoney(100);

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
        {saveSucceeded && (
          <Alert variant="success" title={t("availability.depositPolicy.saved")}>
            {previewText}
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
                    amount: formatMoney(2500),
                  }),
                },
                {
                  id: "flat_hold" as const,
                  title: t("availability.depositPolicy.presets.flatHold"),
                  summary: t("availability.depositPolicy.presets.flatHoldSummary", {
                    amount: formatMoney(5000),
                  }),
                },
              ] as const
            ).map((preset) => (
              <Button
                key={preset.id}
                type="button"
                variant="secondary"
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
                  <Text variant="caption" color="secondary" as="span">
                    {preset.summary}
                  </Text>
                </Stack>
              </Button>
            ))}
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
                inputMode="decimal"
                step="0.01"
                min="1"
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
