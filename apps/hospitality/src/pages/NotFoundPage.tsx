import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { ErrorSheet } from "../components/error-page/ErrorPage.js";
import { useDocumentTitle } from "../hooks/useDocumentTitle.js";
import styles from "../components/error-page/ErrorPage.module.css";

interface NotFoundPageProps {
  /**
   * A signed-out visitor (often a guest who mistyped a booking or menu link):
   * plain copy and a link home, nothing that implies they must sign in (#9990).
   */
  readonly guest?: boolean;
}

function GuestNotFound() {
  const { t } = useTranslation();
  useDocumentTitle(t("notFound.guestDocumentTitle"));
  return (
    <ErrorSheet
      kind="notFound"
      title={t("notFound.guestTitle")}
      message={t("notFound.guestMessage")}
      action={
        <Link to="/" className={styles.guestLink}>
          {t("notFound.guestHome")}
        </Link>
      }
    />
  );
}

export function NotFoundPage({ guest = false }: NotFoundPageProps) {
  const { t } = useTranslation();
  if (guest) return <GuestNotFound />;
  return (
    <ErrorSheet
      kind="notFound"
      title="404"
      message={t("notFound.message")}
      action={
        <Link to="/timeline" className={styles.primaryLink}>
          {t("notFound.back")}
        </Link>
      }
    />
  );
}
