import { useState } from "react";
import { Link } from "react-router";
import { motion, AnimatePresence } from "framer-motion";
import {
  Banner,
  Button,
  Dialog,
  Toggle,
  Stack,
  Divider,
  useMotionPreset,
} from "@mattbutlerengineering/rialto";
import { precision } from "@mattbutlerengineering/rialto/motion";
import type { CookiePreferences } from "./useCookieConsent";
import styles from "./CookieConsent.module.css";

/* ── Banner ──────────────────────────────────── */

interface CookieBannerProps {
  consented: boolean;
  onAcceptAll: () => void;
  onRejectAll: () => void;
  onCustomize: () => void;
}

export function CookieBanner({
  consented,
  onAcceptAll,
  onRejectAll,
  onCustomize,
}: CookieBannerProps) {
  const { reduced: shouldReduceMotion } = useMotionPreset();

  return (
    <AnimatePresence>
      {!consented && (
        <motion.div
          className={styles.bannerContainer}
          initial={shouldReduceMotion ? undefined : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={shouldReduceMotion ? undefined : { opacity: 0, y: 16 }}
          transition={shouldReduceMotion ? { duration: 0 } : precision}
        >
          <Banner
            variant="info"
            action={
              <Stack direction="row" gap="xs">
                <Button variant="ghost" size="sm" onClick={onRejectAll}>
                  Reject All
                </Button>
                <Button variant="secondary" size="sm" onClick={onCustomize}>
                  Customize
                </Button>
                <Button variant="primary" size="sm" onClick={onAcceptAll}>
                  Accept All
                </Button>
              </Stack>
            }
          >
            We use cookies to enhance your browsing experience and personalize content.{" "}
            <Link to="/privacy" className={styles.privacyLink}>
              Privacy Policy
            </Link>
          </Banner>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

CookieBanner.displayName = "CookieBanner";

/* ── Preferences Dialog ──────────────────────── */

interface CategoryDef {
  key: keyof CookiePreferences;
  label: string;
  description: string;
  disabled?: boolean;
  disabledReason?: string;
}

const CATEGORIES: readonly CategoryDef[] = [
  {
    key: "essential",
    label: "Essential",
    description: "Required for the website to function properly.",
    disabled: true,
    disabledReason: "Required for the site to function",
  },
  {
    key: "functional",
    label: "Functional",
    description: "Remember your preferences and settings.",
  },
  {
    key: "marketing",
    label: "Marketing",
    description: "Used to deliver personalized advertisements.",
  },
];

interface CookiePreferencesDialogProps {
  open: boolean;
  onClose: () => void;
  preferences: CookiePreferences;
  onSave: (prefs: Omit<CookiePreferences, "essential">) => void;
  onRejectAll: () => void;
}

export function CookiePreferencesDialog({
  open,
  onClose,
  preferences,
  onSave,
  onRejectAll,
}: CookiePreferencesDialogProps) {
  const [edits, setEdits] = useState<{
    base: CookiePreferences;
    values: Partial<Omit<CookiePreferences, "essential">>;
  }>({ base: preferences, values: {} });
  if (!open && Object.keys(edits.values).length > 0) {
    setEdits({ base: preferences, values: {} });
  }
  const currentEdits = edits.base === preferences ? edits.values : {};
  const draft: CookiePreferences = {
    ...preferences,
    ...currentEdits,
    essential: true,
  };

  const handleToggle = (key: keyof Omit<CookiePreferences, "essential">) => {
    setEdits({
      base: preferences,
      values: { ...currentEdits, [key]: !draft[key] },
    });
  };

  const handleClose = () => {
    setEdits({ base: preferences, values: {} });
    onClose();
  };

  const handleSave = () => {
    onSave({
      functional: draft.functional,
      marketing: draft.marketing,
    });
    setEdits({ base: preferences, values: {} });
    onClose();
  };

  const handleReject = () => {
    onRejectAll();
    setEdits({ base: preferences, values: {} });
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title="Cookie Preferences"
      description="Choose which cookies you'd like to allow. Essential cookies cannot be disabled."
      footer={
        <Stack direction="row" gap="sm" justify="end">
          <Button variant="ghost" size="sm" onClick={handleReject}>
            Reject All
          </Button>
          <Button variant="primary" size="sm" onClick={handleSave}>
            Save Preferences
          </Button>
        </Stack>
      }
    >
      <Stack gap="xs">
        {CATEGORIES.map((cat, i) => (
          <div key={cat.key}>
            {i > 0 && <Divider />}
            <div className={styles.categoryRow}>
              <div className={styles.categoryInfo}>
                <div className={styles.categoryName}>{cat.label}</div>
                <div className={styles.categoryDescription}>{cat.description}</div>
              </div>
              <Toggle
                label=""
                checked={cat.key === "essential" ? true : draft[cat.key]}
                onCheckedChange={
                  cat.key === "essential"
                    ? undefined
                    : () => handleToggle(cat.key as keyof Omit<CookiePreferences, "essential">)
                }
                disabled={cat.disabled}
                disabledReason={cat.disabledReason}
                aria-label={`${cat.label} cookies`}
              />
            </div>
          </div>
        ))}
      </Stack>
    </Dialog>
  );
}

CookiePreferencesDialog.displayName = "CookiePreferencesDialog";
