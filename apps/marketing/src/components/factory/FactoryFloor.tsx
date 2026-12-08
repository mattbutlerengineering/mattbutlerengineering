import { useState } from "react";
import { Button, Heading, Text } from "@mattbutlerengineering/rialto";
import styles from "./FactoryFloor.module.css";

/**
 * The idea-to-prod assembly-line page for this repo, committed at
 * docs/assembly-line/index.html and published to Pages by storybook.yml.
 * Refresh steps: docs/claude-reference.md § Continuous Improvement Loop.
 * The edge CSP's frame-src names this exact URL (infrastructure/worker/csp.js).
 */
const ASSEMBLY_LINE_URL =
  "https://mattbutlerengineering.github.io/mattbutlerengineering/assembly-line/";

/**
 * Click-to-load: the page is a few megabytes of animated WebGL, so nothing is
 * fetched or moves until asked, and closing it removes the frame — the stop
 * control for its ambient motion (WCAG 2.2.2). The framed page handles
 * reduced motion and the colour scheme itself.
 */
export function FactoryFloor() {
  const [open, setOpen] = useState(false);

  return (
    <section className={styles.floor}>
      <Heading level={2}>The factory floor</Heading>
      <Text color="secondary">
        Each pipeline run in this repository is a crate on an assembly line, one machine per stage.
        Play replays the history. It is a dated snapshot, not a live feed.
      </Text>
      <div className={styles.actions}>
        <Button aria-expanded={open} onClick={() => setOpen((wasOpen) => !wasOpen)}>
          {open ? "Close the factory floor" : "Show the factory floor"}
        </Button>
        <a
          href={ASSEMBLY_LINE_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Open the factory floor full screen (opens in new tab)"
          className={styles.link}
        >
          Open the factory floor full screen
        </a>
      </div>
      {open && (
        <iframe
          src={ASSEMBLY_LINE_URL}
          title="Animated factory floor of this repository's pipeline runs"
          // Cross-origin, so allow-same-origin grants it github.io, not us;
          // the page needs it to import its inlined renderer, and
          // allow-downloads for its "Export clip" button.
          sandbox="allow-scripts allow-same-origin allow-downloads"
          className={styles.frame}
        />
      )}
    </section>
  );
}
