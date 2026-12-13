import { forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { motion } from "framer-motion";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import styles from "./Hero.module.css";

/* ── Types ───────────────────────────────────── */

/**
 * Marketing splash section with centered content, atmospheric
 * decorative touches, and a staggered entrance. The title and subtitle
 * (Hero's LCP candidates) settle into place without fading — they stay
 * opaque and only their position animates, as do the eyebrow and actions;
 * only the decorative divider still fades up.
 *
 * Wrap text in `<span className="accent">` inside `title`
 * to apply the gold accent color.
 *
 * @example
 * <Hero
 *   eyebrow="Design System"
 *   title={<>Precision meets <span className="accent">warmth</span></>}
 *   subtitle="A component library for premium digital products."
 *   actions={<Button variant="primary">Get started</Button>}
 * />
 */
export interface HeroProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  /** Small uppercase label above the title. */
  eyebrow?: string;
  /** Main heading — supports ReactNode for accent span wrapping. */
  title: ReactNode;
  /** Description paragraph below the title. */
  subtitle?: string;
  /** CTA buttons or links slot. */
  actions?: ReactNode;
  /** Minimum section height. Default "85vh". */
  minHeight?: string;
  /** Show a gold accent divider between subtitle and actions. Default true. */
  showDivider?: boolean;
}

/* ── Animation variants ──────────────────────── */

const fadeUp = {
  hidden: { opacity: 0, y: 24 },
  visible: { opacity: 1, y: 0 },
};

// The title and subtitle are Hero's largest-contentful-paint candidates (the
// subtitle is the mobile one, #9915). Fading them in from opacity:0 keeps
// them unpainted until the entrance settles, which directly delays LCP
// (#4847). They stay fully opaque and only settle into place. The actions
// slot does too (#9972): the CTAs are the page's primary interaction, and a
// stalled or throttled animation clock must never leave them at opacity 0.
// Same for the eyebrow (#11875): audits caught it mid-fade, pale and illegible.
const settleUp = {
  hidden: { opacity: 1, y: 24 },
  visible: { opacity: 1, y: 0 },
};

/* ── Component ───────────────────────────────── */

export const Hero = forwardRef<HTMLElement, HeroProps>(
  (
    {
      eyebrow,
      title,
      subtitle,
      actions,
      minHeight = "85vh",
      showDivider = true,
      className,
      style,
      id,
      "aria-label": ariaLabel,
      ...rest
    },
    ref
  ) => {
    // Avoid spreading arbitrary HTML attrs onto motion.section (type conflict)
    void rest;
    const motionPreset = useMotionPreset();
    const shouldReduceMotion = motionPreset.reduced;
    const transition = motionPreset.springGentle;

    const classes = cn(styles.hero, className);

    return (
      <motion.section
        ref={ref}
        className={classes}
        style={{ minHeight, ...style }}
        id={id}
        aria-label={ariaLabel}
        initial="hidden"
        animate="visible"
        transition={{ staggerChildren: shouldReduceMotion ? 0 : 0.12 }}
      >
        <div className={styles.content}>
          {eyebrow && (
            <motion.p className={styles.eyebrow} variants={settleUp} transition={transition}>
              {eyebrow}
            </motion.p>
          )}

          <motion.h1 className={styles.title} variants={settleUp} transition={transition}>
            {title}
          </motion.h1>

          {subtitle && (
            <motion.p className={styles.subtitle} variants={settleUp} transition={transition}>
              {subtitle}
            </motion.p>
          )}

          {showDivider && (
            <motion.hr className={styles.divider} variants={fadeUp} transition={transition} />
          )}

          {actions && (
            <motion.div className={styles.actions} variants={settleUp} transition={transition}>
              {actions}
            </motion.div>
          )}
        </div>
      </motion.section>
    );
  }
);

Hero.displayName = "Hero";
