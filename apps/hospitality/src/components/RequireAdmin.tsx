import type { ReactNode } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { useIsAdmin } from "../hooks/useIsAdmin.js";
import { ErrorPage } from "./error-page/ErrorPage.js";
import styles from "./error-page/ErrorPage.module.css";

interface RequireAdminProps {
  readonly children: ReactNode;
}

/**
 * Route guard for admin-only pages (#3069). Non-admins get the 403 page
 * (#12469), so a hand-typed `/admin` URL cannot reach the Users panel — the
 * nav gate alone (hiding the link) is not an authorization boundary.
 */
export function RequireAdmin({ children }: RequireAdminProps) {
  const isAdmin = useIsAdmin();
  const { t } = useTranslation();

  if (!isAdmin) {
    return (
      <ErrorPage
        kind="forbidden"
        action={
          <Link to="/timeline" className={styles.primaryLink}>
            {t("errorPage.forbidden.action")}
          </Link>
        }
      />
    );
  }

  return <>{children}</>;
}

RequireAdmin.displayName = "RequireAdmin";
