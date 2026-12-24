import { useState, useEffect } from "react";
import { Card, Badge, Spinner, Heading, Text } from "@mattbutlerengineering/rialto";
import { statusVariant, statusLabel, overallStatus } from "../utils/formatters.js";
import type { ServiceStatus } from "../utils/formatters.js";
import {
  STATUS_SERVICES as SERVICES,
  STATUS_SITES as STATIC_SITES,
  STATUS_SENSOR_REPORT_URL,
  INDEPENDENT_STATUS_URL,
} from "../data/status-probes.js";
import { describeSensorGap } from "../data/ai-health.js";
import styles from "./StatusPage.module.css";

/** Row name for the e2eStability signal pulled from the sensor report (#9016). */
const E2E_SENSOR_NAME = "E2E Tests (main)";

const POLL_INTERVAL_MS = 30_000;
const PROBE_TIMEOUT_MS = 10_000;

function createProbeSignal(parent: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(PROBE_TIMEOUT_MS);
  return typeof AbortSignal.any === "function" ? AbortSignal.any([parent, timeout]) : parent;
}

async function checkService(
  url: string,
  signal: AbortSignal
): Promise<Omit<ServiceStatus, "name" | "url">> {
  const start = Date.now();
  try {
    const response = await fetch(url, {
      signal: createProbeSignal(signal),
    });
    const latency = Date.now() - start;
    if (!response.ok) {
      return { status: "error", latency, checkedAt: new Date().toISOString() };
    }
    const data = await response.json();
    return {
      status: data.status === "ok" ? "ok" : "degraded",
      version: data.version,
      latency,
      checkedAt: new Date().toISOString(),
    };
  } catch {
    return {
      status: "error",
      latency: Date.now() - start,
      checkedAt: new Date().toISOString(),
    };
  }
}

/**
 * Reads the `e2eStability` sensor from the same report `/ai-health` renders,
 * rather than probing an endpoint of its own — the two pages are reporting
 * on the same underlying signal and must not disagree about it (#9016).
 * `degraded`, never `error`, when the sensor itself reports Unavailable —
 * the fetch succeeded, so this is a known data gap, not an outage.
 */
async function checkE2eStability(
  signal: AbortSignal
): Promise<Omit<ServiceStatus, "name" | "url">> {
  const start = Date.now();
  try {
    const response = await fetch(STATUS_SENSOR_REPORT_URL, {
      signal: createProbeSignal(signal),
    });
    const latency = Date.now() - start;
    if (!response.ok) {
      return { status: "error", latency, checkedAt: new Date().toISOString() };
    }
    const data = await response.json();
    const sensor = data?.sensors?.e2eStability ?? {};
    const available = sensor.available === true;
    return {
      status: available ? "ok" : "degraded",
      latency,
      checkedAt: new Date().toISOString(),
      note: available ? undefined : (describeSensorGap(sensor) ?? undefined),
    };
  } catch {
    return {
      status: "error",
      latency: Date.now() - start,
      checkedAt: new Date().toISOString(),
    };
  }
}

async function checkStaticSite(
  url: string,
  signal: AbortSignal
): Promise<Omit<ServiceStatus, "name" | "url">> {
  const start = Date.now();
  try {
    const response = await fetch(url, {
      method: "HEAD",
      signal: createProbeSignal(signal),
    });
    const latency = Date.now() - start;
    return {
      status: response.ok ? "ok" : "error",
      latency,
      checkedAt: new Date().toISOString(),
    };
  } catch {
    return {
      status: "error",
      latency: Date.now() - start,
      checkedAt: new Date().toISOString(),
    };
  }
}

function latencyLabel({ latency }: ServiceStatus): string {
  return latency === undefined ? "Latency: checking…" : `Latency: ${latency}ms`;
}

// A 40-char git SHA shows as 7 chars; the full value stays on the tooltip.
function shortVersion(version: string): string {
  return /^[0-9a-f]{40}$/i.test(version) ? version.slice(0, 7) : version;
}

export function StatusPage() {
  const [services, setServices] = useState<ServiceStatus[]>(
    SERVICES.map((s) => ({ ...s, status: "loading" as const }))
  );
  const [sites, setSites] = useState<ServiceStatus[]>(
    STATIC_SITES.map((s) => ({ ...s, status: "loading" as const }))
  );
  const [e2eSensor, setE2eSensor] = useState<ServiceStatus>({
    name: E2E_SENSOR_NAME,
    url: STATUS_SENSOR_REPORT_URL,
    status: "loading",
  });
  const [lastRefresh, setLastRefresh] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let pollId = 0;
    let activeController: AbortController | null = null;

    async function refresh() {
      const currentPollId = ++pollId;
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;

      const [serviceResults, siteResults, e2eResult] = await Promise.all([
        Promise.all(
          SERVICES.map(async (s) => ({ ...s, ...(await checkService(s.url, controller.signal)) }))
        ),
        Promise.all(
          STATIC_SITES.map(async (s) => ({
            ...s,
            ...(await checkStaticSite(s.url, controller.signal)),
          }))
        ),
        checkE2eStability(controller.signal),
      ]);

      if (cancelled || currentPollId !== pollId) return;

      setServices(serviceResults);
      setSites(siteResults);
      setE2eSensor({ name: E2E_SENSOR_NAME, url: STATUS_SENSOR_REPORT_URL, ...e2eResult });
      setLastRefresh(new Date().toISOString());
    }

    void refresh();
    const interval = setInterval(() => {
      void refresh();
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      pollId += 1;
      activeController?.abort();
      clearInterval(interval);
    };
  }, []);

  const allStatuses = [...services, ...sites, e2eSensor];
  const overall = overallStatus(allStatuses);

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <Heading level={1}>System Status</Heading>
        <div className={styles.overallStatus} data-testid="overall-status">
          <Badge variant={statusVariant(overall)} size="md">
            {overall === "loading" ? "Checking..." : statusLabel(overall)}
          </Badge>
        </div>
        {/* Always rendered so the line's height is reserved before the first probe round. */}
        <Text className={styles.lastChecked}>
          {lastRefresh
            ? `Last checked: ${new Date(lastRefresh).toLocaleTimeString(undefined, { timeZoneName: "short" })} · Refreshes every 30s`
            : "Checking services…"}
        </Text>
        <Text className={styles.independentNote}>
          Hosted on Cloudflare &amp; DigitalOcean — for outage-independent history, see the{" "}
          <a
            href={INDEPENDENT_STATUS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.independentLink}
          >
            independent status page
          </a>
          .
        </Text>
      </header>

      <section className={styles.section}>
        <Heading level={2}>API Services</Heading>
        <div className={styles.serviceGrid}>
          {services.map((service) => (
            <Card key={service.name} className={styles.card}>
              <div className={styles.cardHeader}>
                <Text className={styles.serviceName}>{service.name}</Text>
                {service.status === "loading" ? (
                  <Spinner size="sm" />
                ) : (
                  <Badge variant={statusVariant(service.status)} className={styles.statusBadge}>
                    {statusLabel(service.status)}
                  </Badge>
                )}
              </div>
              {/* Always rendered so the card keeps its height when probe results land (#9888). */}
              <Text className={styles.meta}>
                {latencyLabel(service)}
                {service.version && (
                  <>
                    {" · "}
                    <code className={styles.version} title={`v${service.version}`}>
                      {`v${shortVersion(service.version)}`}
                    </code>
                  </>
                )}
              </Text>
            </Card>
          ))}
        </div>
      </section>

      <section className={styles.section}>
        <Heading level={2}>Static Sites</Heading>
        <div className={styles.serviceGrid}>
          {sites.map((site) => (
            <Card key={site.name} className={styles.card}>
              <div className={styles.cardHeader}>
                <Text className={styles.serviceName}>{site.name}</Text>
                {site.status === "loading" ? (
                  <Spinner size="sm" />
                ) : (
                  <Badge variant={statusVariant(site.status)} className={styles.statusBadge}>
                    {statusLabel(site.status)}
                  </Badge>
                )}
              </div>
              <Text className={styles.meta}>{latencyLabel(site)}</Text>
            </Card>
          ))}
        </div>
      </section>

      <section className={styles.section}>
        <Heading level={2}>CI Signals</Heading>
        <div className={styles.serviceGrid}>
          <Card className={styles.card}>
            <div className={styles.cardHeader}>
              <Text className={styles.serviceName}>{e2eSensor.name}</Text>
              {e2eSensor.status === "loading" ? (
                <Spinner size="sm" />
              ) : (
                <Badge variant={statusVariant(e2eSensor.status)} className={styles.statusBadge}>
                  {statusLabel(e2eSensor.status)}
                </Badge>
              )}
            </div>
            {e2eSensor.note && <Text className={styles.signalNote}>{e2eSensor.note}</Text>}
          </Card>
        </div>
      </section>
    </div>
  );
}
