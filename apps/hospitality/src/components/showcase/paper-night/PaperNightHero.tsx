import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button, Heading, Text, useMotionPreset } from "@mattbutlerengineering/rialto";
import { ART_VARS } from "./night-palette.js";
import { clockText } from "./night-frame.js";
import { PAPER_SCENES, type PaperSceneId } from "./night-script.js";
import { PaperNightArt } from "./PaperNightArt.js";
import { usePaperNightClock } from "./usePaperNightClock.js";
import styles from "./paper-night.module.css";

interface PaperNightHeroProps {
  onSignIn: () => void;
  /** Signs in, then goes to setting up a new venue. */
  onOpenVenue: () => void;
  /** Opens the sign-in-free demo sandbox. */
  onTryDemo: () => void;
  /** True once the sign-in redirect has started. */
  signingIn: boolean;
}

/** Where the "see what is built" link lands: the first feature section. */
const FIRST_FEATURE_ID = "prep";

/**
 * The top of the page: a paper-cut street that lives through one night of
 * service on its own clock, from the afternoon briefing to the next morning.
 * Scrolling never moves it. It rests while off screen, in a hidden tab, or
 * when the visitor pauses it, and the hour buttons jump to any moment. With
 * reduced motion it stays on the first scene until the visitor plays it.
 *
 * Carries the app's one "Sign In" button: the E2E contract (auth.spec.ts)
 * needs exactly one button with that name on the signed-out root, so the
 * closing scene words its own differently.
 */
export function PaperNightHero({
  onSignIn,
  onOpenVenue,
  onTryDemo,
  signingIn,
}: PaperNightHeroProps) {
  const { t } = useTranslation();
  const { reduced } = useMotionPreset();
  const sceneRef = useRef<HTMLElement>(null);
  const clockRef = useRef<HTMLElement>(null);
  const dotsRef = useRef<HTMLElement>(null);
  // Until the visitor chooses, the night plays unless motion is reduced.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const playing = chosen ?? !reduced;
  const { settled, current, jump } = usePaperNightClock({ sceneRef, clockRef, playing, reduced });
  const scene = PAPER_SCENES[settled] ?? PAPER_SCENES[0];
  const sceneId: PaperSceneId = scene?.id ?? "hero";

  // On a phone the hour buttons are one scrolling row; keep the current hour in view.
  useEffect(() => {
    const row = dotsRef.current;
    const current = row?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!row || !current || typeof row.scrollTo !== "function") return;
    row.scrollTo({
      left: current.offsetLeft - (row.clientWidth - current.offsetWidth) / 2,
      behavior: reduced ? "auto" : "smooth",
    });
  }, [current, reduced]);

  const scrollToFeatures = (event: MouseEvent<HTMLAnchorElement>) => {
    const target = document.getElementById(FIRST_FEATURE_ID);
    if (!target) return;
    event.preventDefault();
    target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    target.focus({ preventScroll: true });
  };

  return (
    <section
      ref={sceneRef}
      className={styles.scene}
      style={ART_VARS}
      data-testid="paper-night"
      data-reduced={reduced ? "" : undefined}
      aria-label={t("showcase.night.sceneLabel")}
    >
      <PaperNightArt />
      <div className={styles.copy}>
        <Text as="span" className={styles.chip}>
          <b ref={clockRef} className={styles.clock}>
            {clockText(PAPER_SCENES[0]?.hour ?? 15)}
          </b>
          <Text as="span" className={styles.swap}>
            {t(`showcase.scenes.${sceneId}.name`)}
          </Text>
        </Text>
        <Heading level={1} className={`${styles.headline} ${styles.swap}`}>
          {t(`showcase.scenes.${sceneId}.heading`)}
        </Heading>
        <Text className={`${styles.sub} ${styles.swap}`}>
          {t(`showcase.night.captions.${sceneId}`)}
        </Text>
        <div className={styles.actions}>
          <Button
            variant="primary"
            size="lg"
            onClick={onSignIn}
            isLoading={signingIn}
            loadingText={t("auth.login.busy")}
          >
            {t("auth.login.signIn")}
          </Button>
          <Button variant="secondary" size="lg" onClick={onTryDemo} disabled={signingIn}>
            {t("demo.try")}
          </Button>
          <Button variant="secondary" size="lg" onClick={onOpenVenue} disabled={signingIn}>
            {t("showcase.hero.open")}
          </Button>
          <a href={`#${FIRST_FEATURE_ID}`} className={styles.seeLink} onClick={scrollToFeatures}>
            {t("showcase.hero.start")}
          </a>
        </div>
      </div>
      <nav ref={dotsRef} className={styles.dots} aria-label={t("showcase.night.navLabel")}>
        <Button type="button" className={styles.pause} onClick={() => setChosen(!playing)}>
          {playing ? t("showcase.night.pause") : t("showcase.night.play")}
        </Button>
        {PAPER_SCENES.map((s, i) => (
          <Button
            key={s.id}
            type="button"
            className={styles.dot}
            aria-label={t("showcase.night.hourLabel", {
              time: clockText(s.hour),
              scene: t(`showcase.scenes.${s.id}.name`),
            })}
            aria-current={i === current ? "step" : undefined}
            onClick={() => jump(i)}
          >
            {clockText(s.hour)}
          </Button>
        ))}
      </nav>
    </section>
  );
}
