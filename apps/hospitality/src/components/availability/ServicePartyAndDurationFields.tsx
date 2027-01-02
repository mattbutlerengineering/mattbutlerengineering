import { useTranslation } from "react-i18next";
import { Button, Input, Text } from "@mattbutlerengineering/rialto";
import {
  MAX_DURATION_RULE_MINUTES,
  type DurationRule,
  type PartyRange,
  type ServiceRulesV2,
} from "@mbe/types";
import styles from "./ServicePartyAndDurationFields.module.css";

export interface PartyRangeDraft {
  readonly min: string;
  readonly max: string;
}

export interface DurationRuleDraft {
  readonly minPartySize: string;
  readonly maxPartySize: string;
  readonly durationMinutes: string;
}

function digitsOnly(raw: string): string {
  return raw.replace(/\D/g, "").replace(/^0+/, "");
}

function positiveIntOrUndefined(raw: string): number | undefined {
  const digits = digitsOnly(raw);
  if (digits === "") return undefined;
  const n = Number(digits);
  return Number.isInteger(n) && n >= 1 ? n : undefined;
}

export function partyRangeToDraft(range?: PartyRange): PartyRangeDraft {
  return {
    min: range?.min !== undefined ? String(range.min) : "",
    max: range?.max !== undefined ? String(range.max) : "",
  };
}

export function parsePartyRangeDraft(draft: PartyRangeDraft): PartyRange | undefined {
  const min = positiveIntOrUndefined(draft.min);
  const max = positiveIntOrUndefined(draft.max);
  if (min === undefined && max === undefined) return undefined;
  return {
    ...(min !== undefined ? { min } : {}),
    ...(max !== undefined ? { max } : {}),
  };
}

export function durationRulesToDraft(rules?: readonly DurationRule[]): DurationRuleDraft[] {
  return (rules ?? []).map((rule) => ({
    minPartySize: String(rule.minPartySize),
    maxPartySize: String(rule.maxPartySize),
    durationMinutes: String(rule.durationMinutes),
  }));
}

export function parseDurationRulesDraft(
  drafts: readonly DurationRuleDraft[]
): DurationRule[] | undefined {
  const parsed: DurationRule[] = [];
  for (const row of drafts) {
    const minPartySize = positiveIntOrUndefined(row.minPartySize);
    const maxPartySize = positiveIntOrUndefined(row.maxPartySize);
    const durationMinutes = positiveIntOrUndefined(row.durationMinutes);
    if (minPartySize === undefined || maxPartySize === undefined || durationMinutes === undefined) {
      continue;
    }
    parsed.push({
      minPartySize,
      maxPartySize,
      durationMinutes: Math.min(MAX_DURATION_RULE_MINUTES, durationMinutes),
    });
  }
  return parsed.length > 0 ? parsed : undefined;
}

export type ServiceRulesDraftError =
  "partyRangeOrder" | "durationRuleIncomplete" | "durationRuleOrder" | null;

export function getServiceRulesDraftError(
  partyRange: PartyRangeDraft,
  durationRules: readonly DurationRuleDraft[]
): ServiceRulesDraftError {
  const min = positiveIntOrUndefined(partyRange.min);
  const max = positiveIntOrUndefined(partyRange.max);
  if (min !== undefined && max !== undefined && min > max) {
    return "partyRangeOrder";
  }
  for (const row of durationRules) {
    const rMin = positiveIntOrUndefined(row.minPartySize);
    const rMax = positiveIntOrUndefined(row.maxPartySize);
    const rDur = positiveIntOrUndefined(row.durationMinutes);
    if (rMin === undefined || rMax === undefined || rDur === undefined) {
      return "durationRuleIncomplete";
    }
    if (rMin > rMax) {
      return "durationRuleOrder";
    }
  }
  return null;
}

export function buildServiceRulesPatch(input: {
  pacingCovers: string;
  pacingWindow: number;
  buffer: string | undefined;
  partyRange: PartyRangeDraft;
  durationRules: readonly DurationRuleDraft[];
}): ServiceRulesV2 | undefined {
  const pacingCovers = positiveIntOrUndefined(input.pacingCovers);
  const bufferNum =
    input.buffer !== undefined && input.buffer !== "" ? Number(input.buffer) : undefined;
  const hasBuffer = bufferNum !== undefined && Number.isInteger(bufferNum) && bufferNum >= 0;
  const partyRange = parsePartyRangeDraft(input.partyRange);
  const durationRules = parseDurationRulesDraft(input.durationRules);

  if (pacingCovers === undefined && !hasBuffer && !partyRange && !durationRules) {
    return undefined;
  }
  return {
    version: 1,
    ...(pacingCovers !== undefined
      ? { pacing: { covers: pacingCovers, windowMinutes: input.pacingWindow } }
      : {}),
    ...(hasBuffer ? { bufferMinutes: bufferNum } : {}),
    ...(partyRange ? { partyRange } : {}),
    ...(durationRules ? { durationRules } : {}),
  };
}

export interface ServicePartyAndDurationFieldsProps {
  readonly idScope: string;
  readonly partyRange: PartyRangeDraft;
  readonly onPartyRangeChange: (next: PartyRangeDraft) => void;
  readonly durationRules: readonly DurationRuleDraft[];
  readonly onDurationRulesChange: (next: DurationRuleDraft[]) => void;
}

/**
 * Per-service party size range (`min`/`max`, tightening `Venue.settings.maxPartySize`)
 * and turn-time rules (`durationRules`) rendered alongside `ServicePacingFields` (#12842).
 */
export function ServicePartyAndDurationFields({
  idScope,
  partyRange,
  onPartyRangeChange,
  durationRules,
  onDurationRulesChange,
}: ServicePartyAndDurationFieldsProps) {
  const { t } = useTranslation();
  const error = getServiceRulesDraftError(partyRange, durationRules);

  const updateRule = (index: number, patch: Partial<DurationRuleDraft>) => {
    onDurationRulesChange(
      durationRules.map((rule, i) => (i === index ? { ...rule, ...patch } : rule))
    );
  };

  const addRule = () => {
    onDurationRulesChange([
      ...durationRules,
      { minPartySize: "1", maxPartySize: "4", durationMinutes: "90" },
    ]);
  };

  const removeRule = (index: number) => {
    onDurationRulesChange(durationRules.filter((_, i) => i !== index));
  };

  return (
    <div className={styles.group}>
      <div className={styles.group}>
        <Text variant="caption" color="secondary">
          {t("availabilityV2.serviceRules.partyRangeHint")}
        </Text>
        <div className={styles.pair}>
          <Input
            id={`${idScope}-party-min`}
            label={t("availabilityV2.serviceRules.partyMin")}
            inputMode="numeric"
            value={partyRange.min}
            maxLength={3}
            onChange={(e) => onPartyRangeChange({ ...partyRange, min: digitsOnly(e.target.value) })}
          />
          <Input
            id={`${idScope}-party-max`}
            label={t("availabilityV2.serviceRules.partyMax")}
            inputMode="numeric"
            value={partyRange.max}
            maxLength={3}
            onChange={(e) => onPartyRangeChange({ ...partyRange, max: digitsOnly(e.target.value) })}
          />
        </div>
      </div>

      <div className={styles.group}>
        <Text variant="caption" color="secondary">
          {t("availabilityV2.serviceRules.durationRulesHint")}
        </Text>
        {durationRules.length > 0 && (
          <div className={styles.ruleList}>
            {durationRules.map((rule, index) => (
              <div key={`${idScope}-rule-${index}`} className={styles.ruleRow}>
                <Input
                  size="sm"
                  id={`${idScope}-dur-${index}-min`}
                  label={t("availabilityV2.serviceRules.durationMinParty")}
                  inputMode="numeric"
                  value={rule.minPartySize}
                  maxLength={3}
                  onChange={(e) => updateRule(index, { minPartySize: digitsOnly(e.target.value) })}
                />
                <Input
                  size="sm"
                  id={`${idScope}-dur-${index}-max`}
                  label={t("availabilityV2.serviceRules.durationMaxParty")}
                  inputMode="numeric"
                  value={rule.maxPartySize}
                  maxLength={3}
                  onChange={(e) => updateRule(index, { maxPartySize: digitsOnly(e.target.value) })}
                />
                <Input
                  size="sm"
                  id={`${idScope}-dur-${index}-minutes`}
                  label={t("availabilityV2.serviceRules.durationMinutes")}
                  inputMode="numeric"
                  value={rule.durationMinutes}
                  maxLength={3}
                  onChange={(e) => {
                    const digits = digitsOnly(e.target.value);
                    const capped =
                      digits !== "" && Number(digits) > MAX_DURATION_RULE_MINUTES
                        ? String(MAX_DURATION_RULE_MINUTES)
                        : digits;
                    updateRule(index, { durationMinutes: capped });
                  }}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label={t("availabilityV2.serviceRules.removeDurationRule", {
                    index: index + 1,
                  })}
                  onClick={() => removeRule(index)}
                >
                  {t("availabilityV2.schedules.removeServiceDay")}
                </Button>
              </div>
            ))}
          </div>
        )}
        <div className={styles.actions}>
          <Button variant="secondary" size="sm" onClick={addRule}>
            {t("availabilityV2.serviceRules.addDurationRule")}
          </Button>
          {durationRules.length > 0 && (
            <Button variant="secondary" size="sm" onClick={() => onDurationRulesChange([])}>
              {t("availabilityV2.serviceRules.clearDurationRules")}
            </Button>
          )}
        </div>
      </div>
      {error && (
        <Text variant="caption" color="warning" role="alert">
          {t(`availabilityV2.serviceRules.errors.${error}`)}
        </Text>
      )}
    </div>
  );
}
