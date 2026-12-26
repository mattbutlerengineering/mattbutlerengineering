import { useTranslation } from "react-i18next";
import { Stack } from "@mattbutlerengineering/rialto";
import { BasicInfoStep, type BasicInfoData, type SlugStatus } from "./BasicInfoStep.js";
import { StepHeading } from "./StepHeading.js";

interface WelcomeStepProps {
  data: BasicInfoData;
  errors: Partial<Record<keyof BasicInfoData, string>>;
  onChange: (data: BasicInfoData) => void;
  onValidate?: () => void;
  slugStatus?: SlugStatus;
}

/**
 * Step 1 of onboarding — a brief welcome moment above the venue name/slug
 * fields. Presentation only: the name/slug field logic and slug-availability
 * UI are reused wholesale from {@link BasicInfoStep}.
 */
export function WelcomeStep({ data, errors, onChange, onValidate, slugStatus }: WelcomeStepProps) {
  const { t } = useTranslation();
  return (
    <Stack gap="md">
      <StepHeading title={t("onboarding.welcome.heading")} intro={t("onboarding.welcome.intro")} />

      <BasicInfoStep
        data={data}
        errors={errors}
        onChange={onChange}
        onValidate={onValidate}
        slugStatus={slugStatus}
      />
    </Stack>
  );
}
