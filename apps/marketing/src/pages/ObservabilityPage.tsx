import { Link } from "react-router";
import { Card, Heading, Text } from "@mattbutlerengineering/rialto";
import styles from "./ObservabilityPage.module.css";

interface Tool {
  readonly name: string;
  readonly collects: string;
  readonly detail: string;
}

const TOOLS: readonly Tool[] = [
  {
    name: "Sentry",
    collects: "Errors only.",
    detail:
      "Crashes and unhandled exceptions from the web apps and the API services, grouped into issues. No tracing and no session replay.",
  },
  {
    name: "Langfuse",
    collects: "AI chat turns.",
    detail:
      "Each turn of the Gen chat, grouped into a session by conversation, so a slow or odd answer can be read back and traced.",
  },
  {
    name: "Grafana",
    collects: "Traces, metrics and logs.",
    detail:
      "Where the services' telemetry lands to be searched and charted: request timings, resource counters and log lines tied to the trace that produced them.",
  },
  {
    name: "OpenTelemetry",
    collects: "Nothing itself.",
    detail:
      "The open standard the services use to emit traces, metrics and logs, so the backend can change without touching service code.",
  },
];

const FLOW: readonly string[] = [
  "A guest or staff member makes a request; the service handles it.",
  "The service emits a trace, metrics and log lines through OpenTelemetry.",
  "Those land in Grafana, where a log line links to its trace.",
  "If the request throws, Sentry records the error as an issue.",
  "If it was an AI chat turn, Langfuse keeps the turn for review.",
];

export function ObservabilityPage() {
  return (
    <section className={styles.container}>
      <Heading level={1} className={styles.heading}>
        Observability
      </Heading>
      <Text className={styles.subtitle}>
        What the platform records about itself, and where to look. This page is an explainer: it
        shows no live data.
      </Text>

      <div className={styles.tools}>
        {TOOLS.map((tool) => (
          <Card key={tool.name} className={styles.card}>
            <Heading level={2} className={styles.toolName}>
              {tool.name}
            </Heading>
            <Text className={styles.collects}>{tool.collects}</Text>
            <Text className={styles.detail}>{tool.detail}</Text>
          </Card>
        ))}
      </div>

      <Heading level={2} className={styles.sectionHeading}>
        How a request flows
      </Heading>
      <ol className={styles.flow}>
        {FLOW.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>

      <Heading level={2} className={styles.sectionHeading}>
        See it live
      </Heading>
      <Text>
        <Link to="/status" className={styles.link}>
          Status
        </Link>{" "}
        shows whether the services are up right now.{" "}
        <Link to="/ai-health" className={styles.link}>
          AI health
        </Link>{" "}
        shows how the AI agent system is doing.
      </Text>
    </section>
  );
}
