import type { ReactElement } from "react";
import { Heading, Text } from "@mattbutlerengineering/rialto";
import { CONCEPT_IDS, type ConceptId } from "./registry.js";
import { ResourceChip, type ResourceChipSize } from "./ResourceChip.js";
import { CONTROL_GLYPHS, UtilityIcon } from "./UtilityIcon.js";
import styles from "./ConceptSheet.module.css";

/** The chip sizes the sidebar (20), the palette and chat (24) and page headers (32) draw. */
const SIZES: readonly ResourceChipSize[] = [32, 24, 20];

/* Dev-only review sheet: plain English names, since ADR-045 rule 14 has the Owner judge each drawing against its name. */
const NAMES: Readonly<Record<ConceptId, string>> = {
  dashboard: "Dashboard",
  briefing: "Tonight's Service",
  timeline: "Timeline",
  host: "Host stand",
  night: "The night in numbers",
  menus: "Menus",
  events: "Events",
  chat: "Chat",
  profile: "Profile",
  settings: "Settings",
  terminology: "Terminology",
  users: "Users",
  activity: "Activity",
};

function Panel({ theme }: { readonly theme: "light" | "dark" }): ReactElement {
  return (
    <div className={styles["panel"]} data-theme={theme} data-concept-panel={theme}>
      <Heading level={3} className={styles["panelTitle"]}>
        {theme}
      </Heading>
      <ul className={styles["rows"]}>
        {CONCEPT_IDS.map((id) => (
          <li key={id} className={styles["row"]}>
            <Text as="span" className={styles["chips"]}>
              {SIZES.map((size) => (
                <ResourceChip key={size} resource={id} size={size} />
              ))}
            </Text>
            <Text as="span" className={styles["label"]}>
              <ResourceChip resource={id} size={20} />
              <Text as="span">{NAMES[id]}</Text>
            </Text>
          </li>
        ))}
      </ul>
      {/* eslint-disable-next-line mbe-local/no-literal-ui-strings -- dev-only sheet, see below */}
      <Heading level={4} className={styles["panelTitle"]}>
        Controls
      </Heading>
      <ul className={styles["controls"]}>
        {CONTROL_GLYPHS.map((glyph) => (
          <li key={glyph} className={styles["control"]}>
            <UtilityIcon glyph={glyph} />
            <Text as="span">{glyph}</Text>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The review sheet for the concept stickers and control glyphs (ADR-071 rule 7, ADR-045 rule 14):
 * every concept at the three chip sizes, in both themes, with its name beside it. Dev only; the
 * recall sheet above it stays unlabelled.
 */
export function ConceptSheet(): ReactElement {
  return (
    <section className={styles["sheet"]} data-concept-sheet="">
      {/* eslint-disable-next-line mbe-local/no-literal-ui-strings -- dev-only sheet, absent from production builds; a catalog key would add a src/i18n/catalogs file */}
      <Heading level={2}>Concept stickers and control glyphs</Heading>
      <div className={styles["panels"]}>
        <Panel theme="light" />
        <Panel theme="dark" />
      </div>
    </section>
  );
}
