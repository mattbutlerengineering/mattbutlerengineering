import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Stack, Text } from "@mattbutlerengineering/rialto";
import styles from "./SiteLiveReveal.module.css";

interface SiteLiveRevealProps {
  /** Absolute URL of the venue's public page, built from the saved slug. */
  url: string;
  onContinue: () => void;
}

/**
 * Shown once, right after launch: the guest-facing page address with a copy
 * button and an open-in-new-tab link. The URL stays visible and selectable
 * whether or not the clipboard works.
 */
export function SiteLiveReveal({ url, onContinue }: SiteLiveRevealProps) {
  const { t } = useTranslation();
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const continuedRef = useRef(false);
  const headingRef = useRef<HTMLElement>(null);

  // The celebration view unmounts into this one; move focus so keyboard and screen-reader users land here.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  };

  const handleContinue = () => {
    if (continuedRef.current) return;
    continuedRef.current = true;
    onContinue();
  };

  return (
    <Stack gap="md" className={styles.reveal}>
      <Text as="h2" variant="label" ref={headingRef} tabIndex={-1}>
        {t("onboarding.launch.siteLive.heading")}
      </Text>
      <Text variant="body" className={styles.url}>
        {url}
      </Text>
      <div className={styles.actions}>
        <Button variant="secondary" onClick={() => void copy()}>
          {t("onboarding.launch.siteLive.copy")}
        </Button>
        <a className={styles.open} href={url} target="_blank" rel="noopener noreferrer">
          {t("onboarding.launch.siteLive.open")}
        </a>
      </div>
      <div role="status" aria-live="polite">
        {copyState === "copied" && (
          <Text variant="caption">{t("onboarding.launch.siteLive.copied")}</Text>
        )}
        {copyState === "failed" && (
          <Text variant="caption">{t("onboarding.launch.siteLive.copyFailed")}</Text>
        )}
      </div>
      <Button onClick={handleContinue}>{t("onboarding.launch.siteLive.continue")}</Button>
    </Stack>
  );
}
