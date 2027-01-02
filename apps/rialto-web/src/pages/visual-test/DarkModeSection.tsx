import {
  Alert,
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  EmptyState,
  Input,
  TapeChart,
  Text,
  Toggle,
} from "@mattbutlerengineering/rialto";
import { Section } from "./Section";
import { tapeChartDefaultReservations, tapeChartDefaultRooms } from "./fixtures";
import styles from "./VisualTest.module.css";

/**
 * Dark-mode demo section of the Visual Test Harness — re-renders a subset of
 * components under `data-theme="dark"` for dark-mode screenshot regression.
 */
export function DarkModeSection() {
  return (
    <div data-theme="dark" data-testid="dark-mode-section">
      <div
        className={styles.page}
        style={{
          background: "#1a1918",
          borderRadius: "var(--rialto-radius-soft)",
        }}
      >
        <Section id="dark-buttons" title="Dark — Buttons">
          <div className={styles.card}>
            <Button variant="primary">Primary</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="ghost">Ghost</Button>
          </div>
        </Section>

        <Section id="dark-inputs" title="Dark — Inputs">
          <div className={styles.cardColumn}>
            <Input label="Default" placeholder="Placeholder" />
            <Input label="Error" error />
          </div>
        </Section>

        <Section id="dark-alerts" title="Dark — Alerts">
          <div className={styles.cardColumn}>
            <Alert variant="info">Info in dark mode.</Alert>
            <Alert variant="success">Success in dark mode.</Alert>
            <Alert variant="warning">Warning in dark mode.</Alert>
            <Alert variant="error">Error in dark mode.</Alert>
          </div>
        </Section>

        <Section id="dark-toggles" title="Dark — Toggles & Checkboxes">
          <div className={styles.card}>
            <Toggle label="Off" />
            <Toggle label="On" defaultChecked />
            <Checkbox label="Unchecked" />
            <Checkbox label="Checked" checked />
          </div>
        </Section>

        <Section id="dark-badges" title="Dark — Badges">
          <div className={styles.card}>
            <Badge variant="neutral">Neutral</Badge>
            <Badge variant="accent">Accent</Badge>
            <Badge variant="success">Success</Badge>
            <Badge variant="error">Error</Badge>
          </div>
        </Section>

        <Section id="dark-cards" title="Dark — Card">
          <div className={styles.card}>
            <Card title="Dark Card">
              <Text>Content in dark mode.</Text>
            </Card>
          </div>
        </Section>

        <Section id="dark-banner" title="Dark — Banner">
          <div className={styles.cardColumn}>
            <Banner variant="info">Info banner in dark mode.</Banner>
            <Banner variant="warning">Warning banner in dark mode.</Banner>
          </div>
        </Section>

        <Section id="dark-avatar" title="Dark — Avatar">
          <div className={styles.card}>
            <Avatar name="Alice" size="md" status="online" />
            <Avatar name="Bob" size="md" status="busy" />
            <Avatar name="Carol" size="md" />
          </div>
        </Section>

        <Section id="dark-emptystate-first-use" title="Dark — EmptyState first use">
          <div className={styles.card}>
            <EmptyState
              illustration="reservations"
              kind="first-use"
              heading="No reservations yet"
              description="New bookings for this day will appear here."
              action={<Button variant="primary">Add reservation</Button>}
            />
          </div>
        </Section>

        <Section id="dark-emptystate-no-results" title="Dark — EmptyState no results">
          <div className={styles.card}>
            <EmptyState
              illustration="search"
              kind="no-results"
              heading="No results found"
              description="Try adjusting your search or filters."
              action={<Button variant="secondary">Clear filters</Button>}
            />
          </div>
        </Section>

        <Section id="dark-emptystate-cleared" title="Dark — EmptyState cleared">
          <div className={styles.card}>
            <EmptyState
              illustration="caught-up"
              kind="cleared"
              heading="All caught up"
              description="There are no pending notifications."
            />
          </div>
        </Section>

        <Section id="dark-emptystate-error" title="Dark — EmptyState error">
          <div className={styles.card}>
            <EmptyState
              illustration="error"
              kind="error"
              heading="This page could not load"
              description="Try again, or go back to the previous page."
              action={<Button variant="secondary">Try again</Button>}
            />
          </div>
        </Section>

        <Section id="dark-emptystate-no-permission" title="Dark — EmptyState no permission">
          <div className={styles.card}>
            <EmptyState
              illustration="permission"
              kind="no-permission"
              heading="You can't open this list"
              description="Ask a manager for access."
            />
          </div>
        </Section>

        <Section id="dark-tape-chart" title="Dark — TapeChart">
          <div className={styles.card}>
            <TapeChart
              strings={{ regionLabel: "Reservations tape chart — Dark" }}
              startDate="2026-01-15"
              endDate="2026-01-22"
              rooms={tapeChartDefaultRooms}
              reservations={tapeChartDefaultReservations}
              currency="USD"
              density="comfortable"
              viewMode="grid"
              // Pins which column is "today"; day labels follow the calendar date (#4450).
              timeZone="UTC"
              onReservationClick={() => {}}
            />
          </div>
        </Section>
      </div>
    </div>
  );
}
