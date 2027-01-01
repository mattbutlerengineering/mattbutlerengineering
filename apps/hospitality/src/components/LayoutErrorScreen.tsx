import type { ComponentProps, ReactNode } from "react";
import { SignedInUser } from "./SignedInUser.js";
import { SiteRow } from "./SiteRow.js";
import styles from "./LayoutErrorScreen.module.css";

interface LayoutErrorScreenProps {
  readonly site: ComponentProps<typeof SiteRow>;
  readonly user: ComponentProps<typeof SignedInUser>;
  readonly children: ReactNode;
}

/** An error shown in place of the whole layout. It has no side nav, so it brings the way out. */
export function LayoutErrorScreen({ site, user, children }: LayoutErrorScreenProps) {
  return (
    <>
      <div className={styles.bar}>
        <SiteRow {...site} />
        <SignedInUser {...user} />
      </div>
      {children}
    </>
  );
}
