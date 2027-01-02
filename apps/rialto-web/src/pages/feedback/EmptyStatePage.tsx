import { Button, DataList, EmptyState, Stack, Text } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { PropsTable } from "../components/PropsTable";
import { EMPTY_ILLUSTRATION_GALLERY } from "./empty-illustration-gallery";
import styles from "../components/ComponentPageLayout.module.css";

export function EmptyStatePage() {
  return (
    <ComponentPageLayout
      name="Empty State"
      description="Shared empty-state anatomy from ADR-109: a unique illustration, a title, one sentence of reason, and a next step."
    >
      <Section title="First use">
        <EmptyState
          illustration="reservations"
          kind="first-use"
          heading="No reservations yet"
          description="New bookings for this day will appear here."
          action={<Button variant="primary">Add reservation</Button>}
          secondaryAction={<a href="/hospitality/help">Read the reservations guide</a>}
        />
      </Section>

      <Section title="No results">
        <EmptyState
          illustration="search"
          kind="no-results"
          heading="No results found"
          description="Try adjusting your search or filters."
          action={<Button variant="secondary">Clear filters</Button>}
        />
      </Section>

      <Section title="Cleared">
        <EmptyState
          illustration="caught-up"
          kind="cleared"
          heading="All caught up"
          description="There are no pending notifications."
        />
      </Section>

      <Section title="Error">
        <EmptyState
          illustration="error"
          kind="error"
          heading="This page could not load"
          description="Try again, or go back to the previous page."
          action={<Button variant="secondary">Try again</Button>}
        />
      </Section>

      <Section title="No permission">
        <EmptyState
          illustration="permission"
          kind="no-permission"
          heading="You can't open this list"
          description="Ask a manager for access."
        />
      </Section>

      <Section title="Help">
        <EmptyState
          illustration="help"
          heading="No matching help topics"
          description="Try another word, or browse the guide from the start."
        />
      </Section>

      <Section title="Illustration gallery">
        <div className={styles.stack}>
          {EMPTY_ILLUSTRATION_GALLERY.map((id) => (
            <EmptyState
              key={id}
              illustration={id}
              size="sm"
              heading={id}
              description="One drawing per page or feature."
            />
          ))}
        </div>
      </Section>

      <Section title="Sizes">
        <div className={styles.stack}>
          <EmptyState
            illustration="rialto-demo"
            size="sm"
            heading="No alerts"
            description="All systems nominal. Alerts will appear here when triggered."
          />
        </div>
      </Section>

      <Section title="Usage Example">
        <Stack gap="md">
          <div
            style={{
              border: "1px solid var(--rialto-border)",
              borderRadius: "var(--rialto-radius-soft)",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                display: "flex",
                padding: "var(--rialto-space-sm) var(--rialto-space-md)",
                borderBottom: "1px solid var(--rialto-border)",
                background: "var(--rialto-surface-recessed)",
                gap: "var(--rialto-space-lg)",
              }}
            >
              {["Driver", "Team", "Lap Time", "Gap"].map((col) => (
                <Text
                  key={col}
                  style={{
                    fontSize: "var(--rialto-text-xs)",
                    fontWeight: "var(--rialto-weight-medium)",
                    color: "var(--rialto-text-tertiary)",
                    flex: 1,
                  }}
                >
                  {col}
                </Text>
              ))}
            </div>
            <div style={{ padding: "var(--rialto-space-xl)" }}>
              <EmptyState
                illustration="rialto-demo"
                size="sm"
                heading="No lap times recorded"
                description="Start a timing session to populate this table."
              />
            </div>
          </div>
        </Stack>
      </Section>

      <Section title="Props">
        <PropsTable component="EmptyState" />
      </Section>

      <Section title="Accessibility">
        <DataList
          items={[
            {
              label: "Heading",
              value: "Rendered through Heading so it fits the page outline",
            },
            {
              label: "Illustration",
              value: "aria-hidden=true — decorative; the heading and description carry the meaning",
            },
            {
              label: "Action",
              value: "Action button and optional help link are keyboard focusable",
            },
            {
              label: "Pattern",
              value: "Replace table or list content with EmptyState. Decision: ADR-109.",
            },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

EmptyStatePage.displayName = "EmptyStatePage";
