import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Button, Dialog, Input, Text } from "@mattbutlerengineering/rialto";
import type { FloorPlan } from "@mbe/types";
import { TemplatePicker, type TemplateSelection } from "./TemplatePicker.js";
import { roomSizeById, roomTemplateById, type RoomLayout } from "./room-templates.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { useUnsavedChanges } from "../../hooks/useUnsavedChanges.js";
import styles from "./NewFloorPlanDialog.module.css";

/**
 * Blank at Cozy is the canvas default, so an operator who names a plan and
 * submits without touching the picker gets exactly the plan this dialog has
 * always created (#7256).
 */
const FORM_ID = "new-floor-plan-form";

const DEFAULT_SELECTION: TemplateSelection = { templateId: "blank", sizeId: "cozy" };

interface NewFloorPlanFormData {
  name: string;
}

export interface NewFloorPlanRequest {
  readonly venueId: string;
  readonly name: string;
  /** The chosen room template, already built at the chosen size. */
  readonly layout: RoomLayout;
}

export interface NewFloorPlanDialogProps {
  venueId: string;
  onCreated: (floorPlan: FloorPlan) => void;
  onClose: () => void;
  onCreate: (request: NewFloorPlanRequest) => Promise<FloorPlan>;
}

export function NewFloorPlanDialog({
  venueId,
  onCreated,
  onClose,
  onCreate,
}: NewFloorPlanDialogProps) {
  const { t } = useTranslation();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selection, setSelection] = useState<TemplateSelection>(DEFAULT_SELECTION);
  const submittingRef = useRef(false);

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<NewFloorPlanFormData>({
    defaultValues: { name: "" },
  });

  const onSubmit = async (data: NewFloorPlanFormData) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    setError(null);

    const size = roomSizeById(selection.sizeId);
    try {
      const floorPlan = await onCreate({
        venueId,
        name: data.name.trim(),
        layout: roomTemplateById(selection.templateId).build(size.width, size.height),
      });
      onCreated(floorPlan);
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

  const hasUnsavedChanges = useUnsavedChanges({ ...watch(), selection });

  return (
    <Dialog
      open
      onClose={handleClose}
      hasUnsavedChanges={hasUnsavedChanges && !isSubmitting}
      title={t("floorPlan.newDialog.title")}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={handleClose} disabled={isSubmitting}>
            {t("floorPlan.newDialog.cancel")}
          </Button>
          <Button
            type="submit"
            form={FORM_ID}
            variant="primary"
            isLoading={isSubmitting}
            loadingText={t("floorPlan.newDialog.creating")}
          >
            {t("floorPlan.newDialog.create")}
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
        onSubmit={(e) => handleSubmit(onSubmit)(e)}
        className={styles.form}
      >
        <div className={styles.fieldGroup}>
          <label htmlFor="floor-plan-name" className={styles.label}>
            {t("floorPlan.newDialog.name")} <Text className={styles.required}>*</Text>
          </label>
          <Input
            id="floor-plan-name"
            type="text"
            required
            placeholder={t("floorPlan.newDialog.placeholder")}
            disabled={isSubmitting}
            error={!!errors.name}
            hint={errors.name?.message}
            {...register("name", {
              validate: (value) => value.trim().length > 0 || t("floorPlan.newDialog.nameRequired"),
            })}
          />
        </div>

        <div className={styles.fieldGroup}>
          <Text className={styles.label}>{t("floorPlan.templates.pickerTitle")}</Text>
          <Text variant="caption" color="secondary">
            {t("floorPlan.templates.pickerDescription")}
          </Text>
          <TemplatePicker
            templateId={selection.templateId}
            sizeId={selection.sizeId}
            onChange={setSelection}
            disabled={isSubmitting}
          />
        </div>
      </form>
    </Dialog>
  );
}
