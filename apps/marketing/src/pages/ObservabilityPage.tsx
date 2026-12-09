import { Heading, Text } from "@mattbutlerengineering/rialto";
import styles from "./ObservabilityPage.module.css";

const TOOLS = [
  {
    name: "Sentry",
    detail:
      "Errors from the web apps and the APIs. It records no performance traces and no session replays, and credentials are redacted before an event is sent.",
  },
  {
    name: "OpenTelemetry",
    detail:
      "The instrumentation inside the three API services. It produces a trace for each request and a set of service metrics.",
  },
  {
    name: "Grafana Cloud",
    detail: "Stores the traces and metrics that OpenTelemetry exports.",
  },
  {
    name: "Langfuse",
    detail:
      "Traces AI chat turns, including prompt and response text, grouped by conversation. The same chat spans also reach Grafana Cloud.",
  },
] as const;

const REQUEST_FLOW = [
  "A web app calls an API service.",
  "OpenTelemetry traces the request, and the trace goes to Grafana Cloud.",
  "An AI chat turn is also sent to Langfuse.",
  "A server error is reported to Sentry.",
] as const;

export function ObservabilityPage() {
  return (
    <div className={styles.container}>
      <Heading level={1}>Observability</Heading>
      <Text className={styles.lead}>
        How errors, requests and AI chat turns on this platform are recorded.
      </Text>

      {TOOLS.map((tool) => (
        <section key={tool.name} className={styles.section}>
          <Heading level={2}>{tool.name}</Heading>
          <Text>{tool.detail}</Text>
        </section>
      ))}

      <section className={styles.section}>
        <Heading level={2}>One request, end to end</Heading>
        <ol className={styles.flow}>
          {REQUEST_FLOW.map((step) => (
            <li key={step}>
              <Text>{step}</Text>
            </li>
          ))}
        </ol>
      </section>

      <Text className={styles.section}>
        For live results, see <a href="/status">Status</a> and <a href="/ai-health">AI health</a>.
      </Text>
    </div>
  );
}
