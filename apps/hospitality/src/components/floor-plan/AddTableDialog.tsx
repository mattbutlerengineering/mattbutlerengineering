import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Button, Dialog, Input, Text } from "@mattbutlerengineering/rialto";
import type { CreateTableRequest } from "@mbe/types";
import {
  SHAPE_DEFAULTS,
  CANVAS_WIDTH,
  CANVAS_HEIGHT,
  placeNewTable,
  type PlacedRect,
} from "./floor-plan-geometry.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import styles from "./AddTableDialog.module.css";

const FORM_ID = "add-table-form";

type TableShape = "rectangle" | "square" | "circle";

interface AddTableFormData {
  name: string;
  capacity: number;
  minCovers: number;
}

export interface AddTableDialogProps {
  venueId: string;
  floorPlanId: string;
  onSubmit: (data: CreateTableRequest) => Promise<void>;
  onClose: () => void;
  /** The plan's own canvas; defaults to the legacy 800x600. */
  canvas?: { width: number; height: number };
  /** Tables already on the plan, so the new one is not dropped on top of one. */
  existingTables?: readonly PlacedRect[];
}

export function AddTableDialog({
  venueId,
  floorPlanId,
  onSubmit,
  onClose,
  canvas = { width: CANVAS_WIDTH, height: CANVAS_HEIGHT },
  existingTables = [],
}: AddTableDialogProps) {
  const { t } = useTranslation();
  const [shape, setShape] = useState<TableShape>("rectangle");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<AddTableFormData>({
    defaultValues: { name: "", capacity: 4, minCovers: 1 },
  });

  const onFormSubmit = async (data: AddTableFormData) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    const dims = SHAPE_DEFAULTS[shape];
    const pos = placeNewTable(canvas, dims, existingTables);
    const request: CreateTableRequest = {
      name: data.name.trim(),
      capacity: Number(data.capacity),
      minCovers: Number(data.minCovers),
      venueId,
      floorPlanId,
      shapeMetadata: {
        shape,
        x: pos.x,
        y: pos.y,
        width: dims.width,
        height: dims.height,
      },
    };

    setIsSubmitting(true);
    setError(null);

    try {
      await onSubmit(request);
    } catch (err) {
      setError(describeApiError(err, t).detail);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const submitError = error;

  // Escape, backdrop and the close affordance must not abandon an in-flight create.
  const handleClose = () => {
    if (!isSubmitting) onClose();
  };

  return (
    <Dialog
      open
      onClose={handleClose}
      title={t("floorPlan.addTableDialog.title")}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={handleClose} disabled={isSubmitting}>
            {t("floorPlan.addTableDialog.cancel")}
          </Button>
          <Button type="submit" form={FORM_ID} variant="primary" disabled={isSubmitting}>
            {isSubmitting
              ? t("floorPlan.addTableDialog.adding")
              : t("floorPlan.addTableDialog.submit")}
          </Button>
        </>
      }
    >
      {submitError && (
        <div role="alert" aria-live="assertive" className={styles.errorBanner}>
          {submitError}
        </div>
      )}

      <form
        id={FORM_ID}
        noValidate
        onSubmit={(e) => handleSubmit(onFormSubmit)(e)}
        className={styles.form}
      >
        <div className={styles.fieldGroup}>
          <label htmlFor="table-name" className={styles.label}>
            {t("floorPlan.addTableDialog.name")} <Text className={styles.required}>*</Text>
          </label>
          <Input
            id="table-name"
            type="text"
            required
            placeholder={t("floorPlan.addTableDialog.placeholder")}
            disabled={isSubmitting}
            error={!!errors.name}
            hint={errors.name?.message}
            {...register("name", {
              validate: (value) =>
                value.trim().length > 0 || t("floorPlan.addTableDialog.nameRequired"),
            })}
          />
        </div>

        <div className={styles.row}>
          <div className={styles.fieldGroup}>
            <label htmlFor="table-capacity" className={styles.label}>
              {t("floorPlan.addTableDialog.capacity")}
            </label>
            <Input
              id="table-capacity"
              type="number"
              min={1}
              disabled={isSubmitting}
              error={!!errors.capacity}
              hint={errors.capacity?.message}
              {...register("capacity", {
                valueAsNumber: true,
                min: { value: 1, message: t("floorPlan.addTableDialog.capacityMin") },
                // An empty field becomes NaN via valueAsNumber, and NaN fails every
                // numeric comparison, so RHF's min rule alone never flags it (#min
                // compares `value < 1`, which is false for NaN too). The server
                // schema requires an integer, so a fractional value (e.g. "2.5")
                // must fail here too, not surface as a generic 400 on submit.
                validate: (value) =>
                  (!Number.isNaN(value) && Number.isInteger(value)) ||
                  t("floorPlan.addTableDialog.capacityMin"),
              })}
            />
          </div>

          <div className={styles.fieldGroup}>
            <label htmlFor="table-min-covers" className={styles.label}>
              {t("floorPlan.addTableDialog.minCovers")}
            </label>
            <Input
              id="table-min-covers"
              type="number"
              min={1}
              disabled={isSubmitting}
              error={!!errors.minCovers}
              hint={errors.minCovers?.message}
              {...register("minCovers", {
                valueAsNumber: true,
                min: { value: 1, message: t("floorPlan.addTableDialog.minCoversMin") },
                // Same NaN gap as capacity's `validate` above: an empty field must
                // fail before the exceeds-capacity check, which NaN also fails to
                // flag (`NaN <= values.capacity` is false, not true). A fractional
                // value must fail the same way — the server requires an integer.
                validate: (value, values) => {
                  if (Number.isNaN(value) || !Number.isInteger(value)) {
                    return t("floorPlan.addTableDialog.minCoversMin");
                  }
                  return (
                    value <= values.capacity ||
                    t("floorPlan.addTableDialog.minCoversExceedsCapacity")
                  );
                },
              })}
            />
          </div>
        </div>

        <div className={styles.fieldGroup}>
          <Text className={styles.label}>{t("floorPlan.addTableDialog.shape")}</Text>
          <div className={styles.shapeSelector}>
            {(["rectangle", "square", "circle"] as TableShape[]).map((s) => (
              <Button
                key={s}
                type="button"
                variant={shape === s ? "primary" : "secondary"}
                className={styles.shapeButton}
                onClick={() => setShape(s)}
                disabled={isSubmitting}
                aria-pressed={shape === s}
              >
                <Text aria-hidden="true">
                  {s === "rectangle" && <RectangleIcon />}
                  {s === "square" && <SquareIcon />}
                  {s === "circle" && <CircleIcon />}
                </Text>
                <Text>{t(`floorPlan.addTableDialog.shapes.${s}`)}</Text>
              </Button>
            ))}
          </div>
        </div>
      </form>
    </Dialog>
  );
}

function RectangleIcon() {
  return (
    <svg width="28" height="20" viewBox="0 0 28 20" fill="none" stroke="currentColor">
      <rect x="2" y="4" width="24" height="12" rx="2" strokeWidth="2" />
    </svg>
  );
}

function SquareIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor">
      <rect x="2" y="2" width="16" height="16" rx="2" strokeWidth="2" />
    </svg>
  );
}

function CircleIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor">
      <circle cx="10" cy="10" r="8" strokeWidth="2" />
    </svg>
  );
}
