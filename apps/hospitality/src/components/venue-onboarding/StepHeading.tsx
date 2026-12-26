import { Heading, Stack, Text } from "@mattbutlerengineering/rialto";

interface StepHeadingProps {
  title: string;
  /** One sentence on what to do on this step. */
  intro: string;
  /** A second line, shown where chat sits beside the form. */
  note?: string;
}

/** The one heading every onboarding step's form starts with (#13968). */
export function StepHeading({ title, intro, note }: StepHeadingProps) {
  return (
    // Focusable so the chat's Review can bring the owner to the form (see OnboardingChat).
    <div data-step-heading tabIndex={-1}>
      <Stack gap="xs">
        <Heading level={2} size={4}>
          {title}
        </Heading>
        <Text variant="body" color="secondary">
          {intro}
        </Text>
        {note && (
          <Text variant="caption" color="secondary">
            {note}
          </Text>
        )}
      </Stack>
    </div>
  );
}
