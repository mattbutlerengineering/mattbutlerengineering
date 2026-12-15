import { useTranslation } from "react-i18next";
import { NeonSign } from "@mattbutlerengineering/rialto";
import { SceneShell } from "./SceneShell.js";
import styles from "./showcase.module.css";

/** The doors scene: the sign is lit, because this is the moment the room opens. */
export function DoorsScene() {
  const { t } = useTranslation();
  return (
    <SceneShell sceneId="doors">
      <NeonSign
        size="lg"
        className={styles.sign}
        shape="swoosh"
        state="open"
        aria-label={t("showcase.doors.open")}
      />
    </SceneShell>
  );
}
