import { useId, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { Text } from "@mattbutlerengineering/rialto";
import { STAGES } from "./tour-script.js";
import { TourGrain, TourStage } from "./TourStage.js";
import styles from "./tour.module.css";

/** All five stages at rest with their captions: reduced motion, and the fallback for the stage. */
export function TourStills(): ReactElement {
  const { t } = useTranslation();
  const grainId = `tour-grain-${useId().replace(/:/g, "")}`;
  return (
    <div className={styles.stills}>
      <svg width="0" height="0" className={styles.defs} aria-hidden="true" focusable="false">
        <TourGrain id={grainId} />
      </svg>
      <ol className={styles.stillList}>
        {STAGES.map((s) => (
          <li key={s.id} className={styles.still}>
            <figure>
              <TourStage stage={s.id} grainId={grainId} />
              <figcaption>
                <Text variant="body">{t(`showcase.tour.stages.${s.id}`)}</Text>
              </figcaption>
            </figure>
          </li>
        ))}
      </ol>
    </div>
  );
}
