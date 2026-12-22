import { TapeChart } from "@mattbutlerengineering/rialto";
import { Section } from "./Section";
import {
  tapeChartDefaultReservations,
  tapeChartDefaultRooms,
  tapeChartStressReservations,
  tapeChartStressRooms,
} from "./fixtures";
import { classifyDormAsShared, makeOverlapScenario } from "../../data/tapechart-fixtures";
import styles from "./VisualTest.module.css";

// Date-pinned and deterministic; the classifier is module-level so its reference is stable.
const OVERLAP = makeOverlapScenario();
const CLASSIFY_OVERLAP = classifyDormAsShared(OVERLAP.rooms);

// Day labels follow the YYYY-MM-DD calendar day. timeZone is pinned so the
// "today" marker stays on the same column across hosts (#4450).
const CHART_TIME_ZONE = "UTC";

/**
 * TapeChart sections of the Visual Test Harness.
 */
export function TapeChartSections() {
  return (
    <>
      {/* ── TapeChart — Default ─────────────── */}
      <Section id="tape-chart-default" title="TapeChart — Default">
        <div className={styles.card}>
          <TapeChart
            startDate="2026-01-15"
            endDate="2026-01-22"
            rooms={tapeChartDefaultRooms}
            reservations={tapeChartDefaultReservations}
            strings={{ regionLabel: "Reservations tape chart — Default" }}
            currency="USD"
            density="comfortable"
            viewMode="grid"
            timeZone={CHART_TIME_ZONE}
            onReservationClick={() => {}}
          />
        </div>
      </Section>

      {/* ── TapeChart — Stress (24 × 14) ───────── */}
      <Section id="tape-chart-stress" title="TapeChart — Stress (24 × 14)">
        <div className={styles.card}>
          <TapeChart
            startDate="2026-01-15"
            endDate="2026-01-29"
            rooms={tapeChartStressRooms}
            reservations={tapeChartStressReservations}
            strings={{ regionLabel: "Reservations tape chart — Stress" }}
            currency="USD"
            density="comfortable"
            viewMode="grid"
            timeZone={CHART_TIME_ZONE}
            onReservationClick={() => {}}
          />
        </div>
      </Section>

      {/* ── TapeChart — Overlaps (dorm classifier: conflict + shared + 3-deep) ── */}
      <Section id="tape-chart-overlaps" title="TapeChart — Overlaps">
        <div className={styles.card}>
          <TapeChart
            startDate="2026-03-02"
            endDate="2026-03-09"
            rooms={OVERLAP.rooms}
            reservations={OVERLAP.reservations}
            strings={{ regionLabel: "Reservations tape chart — Overlaps" }}
            classifyOverlap={CLASSIFY_OVERLAP}
            currency="USD"
            density="comfortable"
            viewMode="grid"
            timeZone={CHART_TIME_ZONE}
            onReservationClick={() => {}}
          />
        </div>
      </Section>
    </>
  );
}
