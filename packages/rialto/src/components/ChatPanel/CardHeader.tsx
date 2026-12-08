import type { ReactNode } from "react";
import { Heading } from "../Heading/Heading.js";
import styles from "./ResourceCards.module.css";

interface CardHeaderProps {
  titleId: string;
  title: string;
  icon?: ReactNode;
  headingLevel?: 2 | 3;
}

/** Title row shared by the proposal and resource cards. The icon is decoration: the title names the resource. */
export function CardHeader({ titleId, title, icon, headingLevel = 3 }: CardHeaderProps) {
  return (
    <div className={styles.header}>
      {icon ? (
        <span className={styles.icon} aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <Heading level={headingLevel} size={6} id={titleId} className={styles.title}>
        {title}
      </Heading>
    </div>
  );
}
