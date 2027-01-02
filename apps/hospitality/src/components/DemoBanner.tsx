import { useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { useAuth } from "@mbe/auth/react";
import { Banner, Button } from "@mattbutlerengineering/rialto";
import { clearDemoSession, resetDemoSession } from "../lib/demo-session.js";
import styles from "./DemoBanner.module.css";

const API_BASE = import.meta.env.VITE_API_URL ?? "";

export function DemoBanner() {
  const { t } = useTranslation();
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  const onReset = async () => {
    setBusy(true);
    try {
      await resetDemoSession(API_BASE);
      window.location.reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.banner} data-testid="demo-banner">
      <Banner variant="info" title={t("demo.banner.title")}>
        <div className={styles.actions}>
          <Button variant="secondary" size="sm" onClick={() => void onReset()} isLoading={busy}>
            {t("demo.banner.reset")}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => navigate("/book/demo")}>
            {t("demo.banner.book")}
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              clearDemoSession();
              void signIn();
            }}
          >
            {t("demo.banner.signIn")}
          </Button>
        </div>
      </Banner>
    </div>
  );
}
