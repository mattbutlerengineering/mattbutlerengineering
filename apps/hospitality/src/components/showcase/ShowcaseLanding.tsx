import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@mbe/auth/react";
import { PaperNightHero } from "./paper-night/PaperNightHero.js";
import { startDemoSession } from "../../lib/demo-session.js";
import { currentHostConfig } from "../../lib/host-brand.js";
import { PrepScene } from "./PrepScene.js";
import { DoorsScene } from "./DoorsScene.js";
import { RushScene } from "./RushScene.js";
import { AssistantScene } from "./AssistantScene.js";
import { GuestScene } from "./GuestScene.js";
import { CloseScene } from "./CloseScene.js";
import { RoadmapScene } from "./RoadmapScene.js";
import { MorningScene } from "./MorningScene.js";
import styles from "./showcase.module.css";

export interface ShowcaseLandingProps {
  /**
   * Called with the page's light on mount, and with null on leaving, so the
   * shell can give the nav the same light.
   */
  onSkyChange?: (sky: "light" | "dark" | null) => void;
  /** The visitor's resolved theme. The whole page holds it; scrolling never changes it. */
  preferredTheme?: "light" | "dark";
}

/**
 * "One night of service": what a signed-out visitor sees at the app's root.
 * A paper street at the top plays the night on its own clock (see
 * paper-night/); the scenes below it are plain sections that scroll on the
 * visitor's own theme. Animation and scroll stay apart: scrolling never moves
 * the clock or changes the light.
 *
 * E2E contract (auth.spec.ts / auth.setup.ts), shared with LoginGate:
 * data-testid="login-prompt" on a visible element, and exactly one button
 * whose accessible name is "Sign In" in en-US.
 */
export function ShowcaseLanding({ onSkyChange, preferredTheme }: ShowcaseLandingProps) {
  const { t } = useTranslation();
  const { signIn, activeNavigator } = useAuth();
  const signingIn = activeNavigator === "signinRedirect";
  const theme = preferredTheme ?? "light";

  useEffect(() => {
    onSkyChange?.(theme);
    return () => onSkyChange?.(null);
  }, [onSkyChange, theme]);

  // The landing title replaces the dashboard's; restored on unmount, as LoginGate does.
  useEffect(() => {
    document.title = t("auth.login.documentTitle");
    return () => {
      document.title = t("shell.dashboardDocumentTitle");
    };
  }, [t]);

  // The landing mounts after the browser's own fragment scroll has run, so a
  // `/hospitality#prep` link finds nothing to land on until the scenes exist.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id) return;
    const scene = document.getElementById(id);
    if (!scene?.hasAttribute("data-scene")) return;
    scene.scrollIntoView({ block: "start" });
    // Native fragment navigation also moves the focus start point; keyboard users tab on from here.
    scene.focus({ preventScroll: true });
  }, []);

  const handleSignIn = () => {
    void signIn();
  };

  return (
    <div className={styles.night} data-testid="login-prompt" data-sky={theme} data-theme={theme}>
      <PaperNightHero
        onSignIn={handleSignIn}
        onOpenVenue={() => void signIn({ returnTo: "/onboarding" })}
        onTryDemo={() => {
          void startDemoSession(import.meta.env.VITE_API_URL ?? "").then(() => {
            window.location.assign(`${currentHostConfig().basename || ""}/`);
          });
        }}
        signingIn={signingIn}
      />
      <PrepScene />
      <DoorsScene />
      <RushScene />
      <AssistantScene />
      <GuestScene />
      <CloseScene />
      <RoadmapScene />
      <MorningScene onSignIn={handleSignIn} />
    </div>
  );
}
