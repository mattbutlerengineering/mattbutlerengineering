import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { Button, Hero, Stack } from "@mattbutlerengineering/rialto";
import { TourStills } from "./TourStills.js";
import styles from "../showcase.module.css";

interface TourHeroProps {
  readonly onSignIn: () => void;
  /** True once the sign-in redirect has started. */
  readonly signingIn: boolean;
}

/**
 * The top of the night: the headline, the app's one "Sign In" button (the E2E
 * contract in auth.spec.ts needs exactly one with that name on the signed-out
 * root, so the closing scene words its own differently), the link on to the
 * night, and the papercraft tour as five stills with their captions.
 */
export function TourHero({ onSignIn, signingIn }: TourHeroProps): ReactElement {
  const { t } = useTranslation();
  return (
    <div id="hero" data-scene="hero" className={styles.heroWrapper}>
      <Hero
        eyebrow={t("showcase.hero.eyebrow")}
        title={t("showcase.scenes.hero.heading")}
        subtitle={t("showcase.scenes.hero.body")}
        minHeight="auto"
        actions={
          <Stack direction="row" gap="md" wrap align="center">
            <Button
              variant="primary"
              size="lg"
              onClick={onSignIn}
              isLoading={signingIn}
              loadingText={t("auth.login.busy")}
            >
              {t("auth.login.signIn")}
            </Button>
            <a href="#prep" className={styles.secondaryCtaLink}>
              {t("showcase.hero.start")}
            </a>
          </Stack>
        }
      />
      <div className={styles.tourStills}>
        <TourStills />
      </div>
    </div>
  );
}
