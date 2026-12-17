import type { JSX, ReactNode } from "react";
import styles from "./ErrorPage.module.css";

export type ErrorArtKind = "notFound" | "forbidden" | "busy" | "broken";

/** What stands on the pavement under the awning, one cut-out per kind of trouble. */
const SCENE: Readonly<Record<ErrorArtKind, ReactNode>> = {
  // An empty table with its chair pushed back.
  notFound: (
    <>
      <path className={styles.paperAccent} d="M70 76h60v6H70z" />
      <path className={styles.paperInk} d="M97 82h6v24h-6zM84 106h32v4H84z" />
      <path className={styles.paperInk} d="M148 66h5v44h-5zM132 88h21v5h-21zM132 93h5v17h-5z" />
    </>
  ),
  // A rope across the door.
  forbidden: (
    <>
      <path className={styles.paperInk} d="M82 58h36v52H82z" />
      <path className={styles.paperInk} d="M58 74h6v36h-6zM136 74h6v36h-6z" />
      <path className={styles.paperAccent} d="M61 78q39 30 78 0v7q-39 30-78 0z" />
    </>
  ),
  // A line out the door.
  busy: (
    <>
      {[56, 86, 116, 146].map((x) => (
        <g key={x}>
          <circle className={styles.paperInk} cx={x} cy="76" r="8" />
          <path className={styles.paperAccent} d={`M${x - 11} 110q0-24 11-24t11 24z`} />
        </g>
      ))}
    </>
  ),
  // A plate in two pieces.
  broken: (
    <>
      <path className={styles.paperAccent} d="M52 98q18 14 44 12l-8-9 9-8q-30-4-45 5z" />
      <path className={styles.paperAccent} d="M150 96q-18 16-44 14l5-10-10-8q32-6 49 4z" />
      <path className={styles.paperInk} d="M96 72l3 12-7-2zM112 66l-2 13-6-5z" />
    </>
  ),
};

/** A small, still paper-cut street front (ADR-070's voice). Decorative: the heading says it all. */
export function ErrorArt({ kind }: { readonly kind: ErrorArtKind }): JSX.Element {
  return (
    <svg className={styles.art} viewBox="0 0 200 120" aria-hidden="true" data-error-art={kind}>
      <path className={styles.paperSheet} d="M30 30h140v80H30z" />
      <path
        className={styles.paperAccent}
        d="M22 20h156v18q-13 12-26 0-13 12-26 0-13 12-26 0-13 12-26 0-13 12-26 0-13 12-26 0z"
      />
      {SCENE[kind]}
      <path className={styles.paperInk} d="M12 110h176v4H12z" />
    </svg>
  );
}
