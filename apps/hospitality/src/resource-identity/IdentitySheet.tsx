import type { ReactElement, ReactNode } from "react";
import { Heading, Text } from "@mattbutlerengineering/rialto";
import { ResourceChip } from "./ResourceChip.js";
import { sheetOrder } from "./sheet-order.js";
import styles from "./IdentitySheet.module.css";

function Panel({ theme }: { readonly theme: "light" | "dark" }): ReactElement {
  return (
    <section className={styles["panel"]} data-theme={theme}>
      <Heading level={2} className={styles["panelTitle"]}>
        {theme}
      </Heading>
      <ol className={styles["cells"]}>
        {sheetOrder().map((id, i) => (
          <li key={id} className={styles["cell"]}>
            <ResourceChip resource={id} size={32} />
            <Text className={styles["number"]}>{i + 1}</Text>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * Hide-the-text sheet (dev only): the 21 chips with no labels, in both themes, for the PRD's
 * recall check. Testers write a resource name per number; the key is `sheetOrder()`.
 */
export function IdentitySheet({ children }: { readonly children?: ReactNode }): ReactElement {
  return (
    <main className={styles["sheet"]}>
      {/* eslint-disable-next-line mbe-local/no-literal-ui-strings -- dev-only sheet, absent from production builds; a catalog key would add a src/i18n/catalogs file */}
      <Heading level={1} className={styles["title"]}>
        Resource identity sheet
      </Heading>
      <div className={styles["panels"]}>
        <Panel theme="light" />
        <Panel theme="dark" />
      </div>
      {children}
    </main>
  );
}
