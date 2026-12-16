/* eslint-disable mbe-local/no-literal-ui-strings -- dev-only sheet, absent from production builds; a catalog key would add a src/i18n/catalogs file */
import type { ReactElement } from "react";
import { Heading, Text } from "@mattbutlerengineering/rialto";
import { MockChip } from "./MockChip.js";
import {
  MOCK_CONCEPTS,
  MOCK_DIRECTIONS,
  type MockConcept,
  type MockDirection,
} from "./mock-ids.js";
import styles from "./ConceptMockSheet.module.css";

const CONCEPT_LABEL: Readonly<Record<MockConcept, string>> = {
  dashboard: "Dashboard",
  briefing: "Tonight's Service",
  timeline: "Timeline",
  host: "Host stand",
};

const DIRECTION_LABEL: Readonly<Record<MockDirection, string>> = {
  sticker: "A. Sticker object",
  blocks: "B. Cut blocks",
  riso: "C. Two-ink print",
};

const DIRECTION_NOTE: Readonly<Record<MockDirection, string>> = {
  sticker: "ADR-045 as is: ink outline, several token colours, hard shadow.",
  blocks: "No outline: flat colour blocks, paper knock-outs, hard shadow only.",
  riso: "Line drawing over spot colour printed off register, no shadow.",
};

const TRUE_SIZES = [32, 24, 20] as const;
const ENLARGED = 144;

function Cell({
  concept,
  direction,
}: {
  readonly concept: MockConcept;
  readonly direction: MockDirection;
}): ReactElement {
  return (
    <li className={styles["cell"]}>
      <Text className={styles["directionName"]}>{DIRECTION_LABEL[direction]}</Text>
      <MockChip concept={concept} direction={direction} size={ENLARGED} />
      <div className={styles["trueSizes"]}>
        {TRUE_SIZES.map((size) => (
          <MockChip key={size} concept={concept} direction={direction} size={size} />
        ))}
      </div>
      <div className={styles["navRow"]}>
        <MockChip concept={concept} direction={direction} size={20} />
        <Text>{CONCEPT_LABEL[concept]}</Text>
      </div>
    </li>
  );
}

function Panel({ theme }: { readonly theme: "light" | "dark" }): ReactElement {
  return (
    <section className={styles["panel"]} data-theme={theme}>
      <Heading level={2} className={styles["panelTitle"]}>
        {theme}
      </Heading>
      {MOCK_CONCEPTS.map((concept) => (
        <div key={concept} className={styles["concept"]}>
          <Heading level={3} className={styles["conceptTitle"]}>
            {CONCEPT_LABEL[concept]}
          </Heading>
          <ul className={styles["cells"]}>
            {MOCK_DIRECTIONS.map((direction) => (
              <Cell key={direction} concept={concept} direction={direction} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

/**
 * Three-direction mock sheet for four concepts that have no sticker yet (ADR-045 rule 12, ADR-071
 * rule 7, #12472). Dev only, like the identity sheet. Each direction is drawn at true 32, 24 and
 * 20px, enlarged, and beside a label at the sidebar's 20px, in both themes. Nothing here is wired
 * into the app: the Owner picks a direction before the full set is drawn.
 */
export function ConceptMockSheet(): ReactElement {
  return (
    <main className={styles["sheet"]}>
      <Heading level={1} className={styles["title"]}>
        Concept sticker directions
      </Heading>
      <ul className={styles["notes"]}>
        {MOCK_DIRECTIONS.map((direction) => (
          <li key={direction}>
            <strong>{DIRECTION_LABEL[direction]}.</strong> {DIRECTION_NOTE[direction]}
          </li>
        ))}
      </ul>
      <div className={styles["panels"]}>
        <Panel theme="light" />
        <Panel theme="dark" />
      </div>
    </main>
  );
}
