import { useState, useEffect, useRef } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Button, Checkbox, Input, Select, Text } from "@mattbutlerengineering/rialto";
import {
  TABLE_FEATURES,
  type Table,
  type TableFeature,
  type UpdateTableRequest,
  takesDepositsIn,
} from "@mbe/types";
import {
  buildTableUpdate,
  parseCurrencyInputToCents,
  parsePositiveInt,
  tableToFormValues,
  type TableDetailsFormValues,
} from "./table-update.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { currencyMinorUnits } from "../../utils/format.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import styles from "./TableDetailsForm.module.css";

/** The text fields react-hook-form owns; `isActive` and `sectionId` are Rialto controls. */
type TextFieldValues = Omit<TableDetailsFormValues, "isActive" | "sectionId" | "features">;

/** Select option value for "No section"; the form value for it is the empty string. */
const NO_SECTION_OPTION = "__none__";

export interface SectionOption {
  id: string;
  name: string;
}

export interface TableDetailsFormProps {
  table: Table;
  /**
   * The sections the table may be put in (its floor plan's). Leave it undefined to hide the
   * Section field — the page passes it for managers only.
   */
  sections?: readonly SectionOption[];
  /** Applies the delta. Rejecting surfaces the message without discarding the edit. */
  onSave: (tableId: string, changes: UpdateTableRequest) => Promise<void>;
  onDelete: (tableId: string) => void;
  /** Reports whether an unsaved edit is pending, so the page can guard navigation. */
  onDirtyChange?: (dirty: boolean) => void;
}

/**
 * Editable details for the table selected on the floor plan.
 *
 * Mount this with `key={table.id}`, so a half-typed edit can never leak onto
 * another table. While nothing is edited the fields follow the table, so a
 * colleague's change shows here as it does on the canvas (#14888).
 *
 * Shape, size and position are deliberately not editable here: they are set at
 * creation and changed by dragging on the canvas, which autosaves separately.
 */
export function TableDetailsForm({
  table,
  sections,
  onSave,
  onDelete,
  onDirtyChange,
}: TableDetailsFormProps) {
  const { t } = useTranslation();
  const { currency } = useVenueFormat();
  const decimals = currencyMinorUnits(currency);
  const currencyStep = decimals === 0 ? "1" : (1 / 10 ** decimals).toFixed(decimals);
  const seeded = tableToFormValues(table, currency);

  // The baseline the delta is measured against. It moves forward on a
  // successful save so the form goes quiet again without a refetch.
  const [initial, setInitial] = useState<TableDetailsFormValues>(seeded);
  const [isActive, setIsActive] = useState(seeded.isActive);
  const [sectionId, setSectionId] = useState(seeded.sectionId);
  const [features, setFeatures] = useState<TableFeature[]>(seeded.features);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<TextFieldValues>({ defaultValues: seeded });

  // Dirtiness comes from the form, never from `buildTableUpdate`: the builder
  // discards values it cannot parse, so a half-typed number would read as no
  // change at all and disable Save while the operator looks at their own edit
  // — with no way to reach the validation message explaining it.
  const hasChanges =
    isDirty ||
    isActive !== initial.isActive ||
    sectionId !== initial.sectionId ||
    features.join() !== initial.features.join();

  useEffect(() => {
    onDirtyChange?.(hasChanges);
    // Unmount (delete, deselection, navigation) must clear the flag, or the
    // page's nav guard stays armed for a form that no longer exists.
    return () => onDirtyChange?.(false);
  }, [hasChanges, onDirtyChange]);

  const seedKey = JSON.stringify(seeded);
  // The table values already taken over: right after a save the table is still the old one.
  const followedKeyRef = useRef(seedKey);
  const latestKeyRef = useRef(seedKey);
  useEffect(() => {
    latestKeyRef.current = seedKey;
    if (hasChanges || isSubmitting || seedKey === followedKeyRef.current) return;
    followedKeyRef.current = seedKey;
    const next = JSON.parse(seedKey) as TableDetailsFormValues;
    setInitial(next);
    setIsActive(next.isActive);
    setSectionId(next.sectionId);
    setFeatures(next.features);
    reset(next);
  }, [hasChanges, isSubmitting, seedKey, reset]);

  const onFormSubmit = async (values: TextFieldValues) => {
    if (submittingRef.current) return;
    const current: TableDetailsFormValues = { ...values, isActive, sectionId, features };
    const changes = buildTableUpdate(initial, current, currency);

    // Whitespace-only edits are dirty to the form but mean nothing to the API.
    // Re-baseline and go quiet rather than sending an empty PATCH.
    if (Object.keys(changes).length === 0) {
      setInitial(current);
      reset(current);
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      await onSave(table.id, changes);
      let saved = current;
      if (latestKeyRef.current !== followedKeyRef.current) {
        // The table was read again during the save: only what this save changed goes over it.
        const edited = Object.entries(current).filter(
          ([key, value]) => String(value) !== String(initial[key as keyof typeof initial])
        );
        const latest = JSON.parse(latestKeyRef.current) as TableDetailsFormValues;
        saved = { ...latest, ...Object.fromEntries(edited) };
        followedKeyRef.current = latestKeyRef.current;
      }
      setInitial(saved);
      setIsActive(saved.isActive);
      setSectionId(saved.sectionId);
      setFeatures(saved.features);
      reset(saved);
    } catch (err) {
      setSubmitError(describeApiError(err, t).detail);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <form noValidate onSubmit={(e) => handleSubmit(onFormSubmit)(e)} className={styles.form}>
      {submitError && (
        <div role="alert" aria-live="assertive" className={styles.errorBanner}>
          {submitError}
        </div>
      )}

      <Input
        label={t("floorPlan.editor.name")}
        type="text"
        disabled={isSubmitting}
        error={!!errors.name}
        hint={errors.name?.message}
        {...register("name", {
          validate: (value) => value.trim().length > 0 || t("floorPlan.editor.nameRequired"),
        })}
      />

      <Input
        label={t("floorPlan.editor.tableNumber")}
        type="text"
        placeholder={t("floorPlan.editor.tableNumberPlaceholder")}
        disabled={isSubmitting}
        {...register("tableNumber")}
      />

      <div className={styles.row}>
        <Input
          label={t("floorPlan.editor.capacity")}
          type="number"
          min={1}
          disabled={isSubmitting}
          error={!!errors.capacity}
          hint={errors.capacity?.message}
          {...register("capacity", {
            validate: (value) =>
              parsePositiveInt(value) !== null || t("floorPlan.editor.capacityMin"),
          })}
        />
        <Input
          label={t("floorPlan.editor.minCovers")}
          type="number"
          min={1}
          disabled={isSubmitting}
          error={!!errors.minCovers}
          hint={errors.minCovers?.message}
          {...register("minCovers", {
            validate: (value, values) => {
              const min = parsePositiveInt(value);
              if (min === null) return t("floorPlan.editor.minCoversMin");
              const max = parsePositiveInt(values.maxCovers);
              if (max !== null && min > max) return t("floorPlan.editor.minCoversExceedsMax");
              return true;
            },
          })}
        />
        <Input
          label={t("floorPlan.editor.maxCovers")}
          type="number"
          min={1}
          disabled={isSubmitting}
          error={!!errors.maxCovers}
          hint={errors.maxCovers?.message}
          {...register("maxCovers", {
            validate: (value, values) => {
              const max = parsePositiveInt(value);
              if (max === null) return t("floorPlan.editor.maxCoversMin");
              const min = parsePositiveInt(values.minCovers);
              if (min !== null && max < min) return t("floorPlan.editor.maxCoversExceedsMin");
              return true;
            },
          })}
        />
      </div>

      <Input
        label={t("floorPlan.editor.location")}
        type="text"
        placeholder={t("floorPlan.editor.locationPlaceholder")}
        disabled={isSubmitting}
        {...register("location")}
      />

      <div className={styles.pricingRow}>
        {takesDepositsIn(currency) ? (
          <Input
            label={t("floorPlan.editor.upgradeFee", { currency })}
            type="number"
            min={0}
            step={currencyStep}
            inputMode={decimals === 0 ? "numeric" : "decimal"}
            placeholder={t("floorPlan.editor.upgradeFeePlaceholder")}
            disabled={isSubmitting}
            error={!!errors.upgradeFee}
            hint={errors.upgradeFee?.message ?? t("floorPlan.editor.upgradeFeeHint")}
            {...register("upgradeFee", {
              validate: (value) =>
                parseCurrencyInputToCents(value, currency) !== "invalid" ||
                t("floorPlan.editor.pricingInvalid"),
            })}
          />
        ) : (
          <Text variant="caption" color="secondary">
            {t("floorPlan.editor.upgradeFeeUnsupported", { currency })}
          </Text>
        )}
        <Input
          label={t("floorPlan.editor.minimumSpend", { currency })}
          type="number"
          min={0}
          step={currencyStep}
          inputMode={decimals === 0 ? "numeric" : "decimal"}
          placeholder={t("floorPlan.editor.minimumSpendPlaceholder")}
          disabled={isSubmitting}
          error={!!errors.minimumSpend}
          hint={errors.minimumSpend?.message ?? t("floorPlan.editor.minimumSpendHint")}
          {...register("minimumSpend", {
            validate: (value) =>
              parseCurrencyInputToCents(value, currency) !== "invalid" ||
              t("floorPlan.editor.pricingInvalid"),
          })}
        />
      </div>

      {sections && (
        <Select
          label={t("floorPlan.editor.section")}
          options={[
            { value: NO_SECTION_OPTION, label: t("floorPlan.editor.noSection") },
            ...sections.map((section) => ({ value: section.id, label: section.name })),
          ]}
          value={sectionId === "" ? NO_SECTION_OPTION : sectionId}
          onChange={(value) => setSectionId(value === NO_SECTION_OPTION ? "" : value)}
          disabled={isSubmitting}
        />
      )}

      <div role="group" aria-labelledby={`${table.id}-features-label`} className={styles.features}>
        <Text id={`${table.id}-features-label`} className={styles.detailLabel}>
          {t("floorPlan.editor.features")}
        </Text>
        {TABLE_FEATURES.map((feature) => (
          <Checkbox
            key={feature}
            label={t(`floorPlan.editor.feature.${feature}`)}
            checked={features.includes(feature)}
            onCheckedChange={(checked) =>
              setFeatures(
                TABLE_FEATURES.filter((f) => (f === feature ? checked : features.includes(f)))
              )
            }
            disabled={isSubmitting}
          />
        ))}
      </div>

      <Checkbox
        label={t("floorPlan.editor.active")}
        description={t("floorPlan.editor.activeDescription")}
        checked={isActive}
        onCheckedChange={setIsActive}
        disabled={isSubmitting}
      />

      <div className={styles.readOnlyField}>
        <Text className={styles.detailLabel}>{t("floorPlan.editor.position")}</Text>
        <div className={styles.detailValueMono}>
          {t("floorPlan.editor.positionValue", {
            x: table.shapeMetadata?.x ?? 0,
            y: table.shapeMetadata?.y ?? 0,
          })}
        </div>
      </div>

      <div className={styles.actions}>
        <Button
          type="submit"
          className={styles.saveButton}
          disabled={!hasChanges || isSubmitting}
          isLoading={isSubmitting}
          loadingText={t("floorPlan.editor.saving")}
        >
          {t("floorPlan.editor.saveTable")}
        </Button>
        <Button
          type="button"
          className={styles.deleteButton}
          onClick={() => onDelete(table.id)}
          disabled={isSubmitting}
        >
          {t("floorPlan.editor.deleteTable")}
        </Button>
      </div>
    </form>
  );
}
