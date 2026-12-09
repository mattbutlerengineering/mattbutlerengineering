import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { DriverLayout } from "../drivers/DriverLayout";
import {
  Alert,
  Badge,
  Button,
  Card,
  DataList,
  Divider,
  Heading,
  Input,
  NumberInput,
  Select,
  Steps,
  Text,
  useDeviceContext,
  useToast,
} from "@mattbutlerengineering/rialto";
import { DEMO_ROUTES } from "../../data/demo-routes";
import { useInvalidSubmitFocus } from "../auth/use-invalid-submit-focus";
import styles from "./TeamCreate.module.css";

/** Simulated network round-trip for team registration — demo-only. */
const REGISTER_NETWORK_MS = 400;
/** How long the success state is visible before the confirmation toast. */
const SUCCESS_SETTLE_MS = 700;
/** Shortened settle beat when the user prefers reduced motion. */
const REDUCED_SUCCESS_SETTLE_MS = 150;
/** Beat after the toast, giving the confirmation a moment to read before
 *  handing off to the dashboard. */
const HANDOFF_DELAY_MS = 700;
/** Shortened handoff beat when the user prefers reduced motion. */
const REDUCED_HANDOFF_DELAY_MS = 150;

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type RegisterPhase = "idle" | "registering" | "success";

const ENGINES = [
  { value: "", label: "Select engine..." },
  { value: "Ferrari", label: "Ferrari" },
  { value: "Mercedes", label: "Mercedes" },
  { value: "Honda RBPT", label: "Honda RBPT" },
  { value: "Renault", label: "Renault" },
];

const COLORS = [
  { value: "", label: "Select color..." },
  { value: "Red", label: "Red" },
  { value: "Silver", label: "Silver" },
  { value: "Orange", label: "Orange" },
  { value: "Blue", label: "Blue" },
  { value: "Green", label: "Green" },
  { value: "White", label: "White" },
  { value: "Black", label: "Black" },
];

interface TeamFormData {
  name: string;
  baseCity: string;
  principal: string;
  founded: number;
  chassis: string;
  engine: string;
  liveryColor: string;
}

const INITIAL_DATA: TeamFormData = {
  name: "",
  baseCity: "",
  principal: "",
  founded: 2024,
  chassis: "",
  engine: "",
  liveryColor: "",
};

const STEP_ITEMS = [
  { label: "Team Info", description: "Name & leadership" },
  { label: "Car Setup", description: "Chassis & livery" },
  { label: "Review", description: "Confirm & submit" },
];

const STEP_HEADING_ID = "register-team-step-heading";

const NAME_REQUIRED = "Team name is required.";
const CITY_REQUIRED = "Base city is required.";
const PRINCIPAL_REQUIRED = "Team principal is required.";
const FOUNDED_RANGE = "Founded year must be 1950–2026.";
const CHASSIS_REQUIRED = "Chassis designation is required.";
const ENGINE_REQUIRED = "Engine supplier is required.";
const LIVERY_REQUIRED = "Livery color is required.";

function validateStep(step: number, data: TeamFormData): string[] {
  if (step === 0) {
    const errs: string[] = [];
    if (!data.name.trim()) errs.push(NAME_REQUIRED);
    if (!data.baseCity.trim()) errs.push(CITY_REQUIRED);
    if (!data.principal.trim()) errs.push(PRINCIPAL_REQUIRED);
    if (data.founded < 1950 || data.founded > 2026) errs.push(FOUNDED_RANGE);
    return errs;
  }
  if (step === 1) {
    const errs: string[] = [];
    if (!data.chassis.trim()) errs.push(CHASSIS_REQUIRED);
    if (!data.engine) errs.push(ENGINE_REQUIRED);
    if (!data.liveryColor) errs.push(LIVERY_REQUIRED);
    return errs;
  }
  return [];
}

export function TeamCreate() {
  const { toast } = useToast();
  const navigate = useNavigate();
  const device = useDeviceContext();

  const [currentStep, setCurrentStep] = useState(0);
  const [data, setData] = useState<TeamFormData>(INITIAL_DATA);
  const [errors, setErrors] = useState<string[]>([]);
  const [phase, setPhase] = useState<RegisterPhase>("idle");
  const isSubmitting = phase !== "idle";
  // After a failed Next, re-check the live values so a corrected field drops
  // its invalid state before the next submit.
  const visibleErrors = errors.length > 0 ? validateStep(currentStep, data) : [];
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const announcedStepRef = useRef(currentStep);
  // A failed Next stays on the same step, so the heading effect below does
  // not run and focus would otherwise stay on Next. Move it to the first
  // invalid field after paint, including a repeat of the same invalid Next.
  const focusFirstInvalid = useInvalidSubmitFocus(formRef);

  // The focused Next/Back button unmounts with the old step, which drops
  // focus on document.body. Move it to the new step's heading so the step
  // name is announced and the next Tab starts at that step's first field.
  // The ref starts equal to the current step, so the first mount is left
  // alone. A failed Next stays on the same step, so this effect does not run.
  useEffect(() => {
    if (announcedStepRef.current === currentStep) return;
    announcedStepRef.current = currentStep;
    stepHeadingRef.current?.focus();
  }, [currentStep]);

  function update<K extends keyof TeamFormData>(key: K, value: TeamFormData[K]) {
    setData((prev) => ({ ...prev, [key]: value }));
  }

  function handleNext(e: FormEvent) {
    e.preventDefault();
    const errs = validateStep(currentStep, data);
    if (errs.length > 0) {
      setErrors(errs);
      focusFirstInvalid();
      return;
    }
    setErrors([]);
    setCurrentStep((s) => s + 1);
  }

  function handleBack() {
    setErrors([]);
    setCurrentStep((s) => s - 1);
  }

  function handleStepClick(index: number) {
    if (index < currentStep) {
      setErrors([]);
      setCurrentStep(index);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setPhase("registering");
    await delay(REGISTER_NETWORK_MS);
    setPhase("success");
    await delay(device.reducedMotion ? REDUCED_SUCCESS_SETTLE_MS : SUCCESS_SETTLE_MS);
    toast({ title: `${data.name} is on the grid`, variant: "success" });
    await delay(device.reducedMotion ? REDUCED_HANDOFF_DELAY_MS : HANDOFF_DELAY_MS);
    navigate(DEMO_ROUTES.dashboard);
  }

  return (
    <DriverLayout
      title="Register Team"
      breadcrumbs={[{ label: "Home", href: "/" }, { label: "Register Team" }]}
    >
      <Steps
        steps={STEP_ITEMS}
        currentStep={currentStep}
        onStepClick={isSubmitting ? undefined : handleStepClick}
        className={styles.steps}
      />

      <Card variant="elevated" className={styles.wizardCard}>
        <div className={styles.stepHeadingWrap}>
          <Heading
            ref={stepHeadingRef}
            level={2}
            size={6}
            id={STEP_HEADING_ID}
            tabIndex={-1}
            className={styles.stepHeading}
          >
            {STEP_ITEMS[currentStep]?.label}
          </Heading>
        </div>
        {visibleErrors.length > 0 && (
          <Alert variant="error" title="Please fix the following:">
            <ul style={{ margin: 0, paddingLeft: "var(--rialto-space-md)" }}>
              {visibleErrors.map((err) => (
                <li key={err}>{err}</li>
              ))}
            </ul>
          </Alert>
        )}

        {currentStep === 0 && (
          // noValidate: the page owns validation so an empty required field
          // still reaches handleNext. Native constraint validation cancels
          // the submit (and shows "Please fill out this field") before the
          // summary can render; whitespace passes `required`, which is why
          // only the untouched case was missing the summary.
          <form ref={formRef} onSubmit={handleNext} className={styles.form} noValidate>
            <div className={styles.fieldRow}>
              <Input
                label="Team Name"
                value={data.name}
                onChange={(e) => update("name", e.target.value)}
                required
                error={visibleErrors.includes(NAME_REQUIRED)}
                hint={visibleErrors.includes(NAME_REQUIRED) ? NAME_REQUIRED : undefined}
                placeholder="e.g. Scuderia Ferrari"
              />
              <Input
                label="Base City"
                value={data.baseCity}
                onChange={(e) => update("baseCity", e.target.value)}
                required
                error={visibleErrors.includes(CITY_REQUIRED)}
                hint={visibleErrors.includes(CITY_REQUIRED) ? CITY_REQUIRED : undefined}
                placeholder="e.g. Maranello"
              />
            </div>
            <div className={styles.fieldRow}>
              <Input
                label="Team Principal"
                value={data.principal}
                onChange={(e) => update("principal", e.target.value)}
                required
                error={visibleErrors.includes(PRINCIPAL_REQUIRED)}
                hint={visibleErrors.includes(PRINCIPAL_REQUIRED) ? PRINCIPAL_REQUIRED : undefined}
                placeholder="e.g. Frédéric Vasseur"
              />
              <NumberInput
                label="Founded"
                value={data.founded}
                onChange={(v) => update("founded", v)}
                min={1950}
                max={2026}
                error={visibleErrors.includes(FOUNDED_RANGE)}
                hint={visibleErrors.includes(FOUNDED_RANGE) ? FOUNDED_RANGE : undefined}
              />
            </div>
            <div className={styles.formActions}>
              <Button variant="secondary" type="button" onClick={() => navigate("/")}>
                Cancel
              </Button>
              <Button variant="primary" type="submit">
                Next
              </Button>
            </div>
          </form>
        )}

        {currentStep === 1 && (
          <form ref={formRef} onSubmit={handleNext} className={styles.form} noValidate>
            <Input
              label="Chassis Designation"
              value={data.chassis}
              onChange={(e) => update("chassis", e.target.value)}
              required
              error={visibleErrors.includes(CHASSIS_REQUIRED)}
              hint={visibleErrors.includes(CHASSIS_REQUIRED) ? CHASSIS_REQUIRED : undefined}
              placeholder="e.g. SF-24"
            />
            <div className={styles.fieldRow}>
              <Select
                label="Engine Supplier"
                value={data.engine}
                onChange={(v) => update("engine", v)}
                options={ENGINES}
                required
                error={visibleErrors.includes(ENGINE_REQUIRED)}
                hint={visibleErrors.includes(ENGINE_REQUIRED) ? ENGINE_REQUIRED : undefined}
              />
              <Select
                label="Primary Livery Color"
                value={data.liveryColor}
                onChange={(v) => update("liveryColor", v)}
                options={COLORS}
                required
                error={visibleErrors.includes(LIVERY_REQUIRED)}
                hint={visibleErrors.includes(LIVERY_REQUIRED) ? LIVERY_REQUIRED : undefined}
              />
            </div>
            <div className={styles.formActions}>
              <Button variant="secondary" type="button" onClick={handleBack}>
                Back
              </Button>
              <Button variant="primary" type="submit">
                Next
              </Button>
            </div>
          </form>
        )}

        {currentStep === 2 && (
          <form onSubmit={handleSubmit} className={styles.form}>
            <div className={styles.reviewGroup}>
              <div className={styles.reviewHeader}>
                <Text variant="label">Team Info</Text>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={isSubmitting}
                  onClick={() => setCurrentStep(0)}
                >
                  Edit
                </Button>
              </div>
              <DataList
                items={[
                  { label: "Team Name", value: data.name },
                  { label: "Base City", value: data.baseCity },
                  { label: "Team Principal", value: data.principal },
                  { label: "Founded", value: String(data.founded) },
                ]}
                striped
              />
            </div>

            <Divider />

            <div className={styles.reviewGroup}>
              <div className={styles.reviewHeader}>
                <Text variant="label">Car Setup</Text>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={isSubmitting}
                  onClick={() => setCurrentStep(1)}
                >
                  Edit
                </Button>
              </div>
              <DataList
                items={[
                  { label: "Chassis", value: data.chassis },
                  { label: "Engine", value: data.engine },
                  {
                    label: "Livery Color",
                    value: (
                      <Badge variant="neutral" size="sm">
                        {data.liveryColor}
                      </Badge>
                    ),
                  },
                ]}
                striped
              />
            </div>

            <div className={styles.formActions}>
              <Button
                variant="secondary"
                type="button"
                disabled={isSubmitting}
                onClick={handleBack}
              >
                Back
              </Button>
              <Button
                variant="primary"
                type="submit"
                disabled={isSubmitting}
                isLoading={phase === "registering"}
                loadingText="Registering..."
              >
                {phase === "success" ? "Registered" : "Register Team"}
              </Button>
            </div>
          </form>
        )}
      </Card>
    </DriverLayout>
  );
}
