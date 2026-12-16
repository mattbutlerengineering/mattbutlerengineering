import { useEffect, type JSX, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { PaperTear, Text } from "@mattbutlerengineering/rialto";
import { PageHeader } from "../PageHeader.js";
import { useFocusAfter } from "../../hooks/useFocusAfter.js";
import { ErrorArt, type ErrorArtKind } from "./ErrorArt.js";
import styles from "./ErrorPage.module.css";

interface ErrorSheetProps {
  readonly kind: ErrorArtKind;
  readonly title: string;
  readonly message: string;
  readonly action?: ReactNode;
}

/**
 * The torn sheet every error page is printed on: art and title above, the way out below.
 * Focus lands on the title, so a screen reader hears what replaced the page.
 */
export function ErrorSheet({ kind, title, message, action }: ErrorSheetProps): JSX.Element {
  const { focusAfter } = useFocusAfter();
  useEffect(() => focusAfter({ kind: "pageHeading" }), [focusAfter]);

  return (
    <div className={styles.container}>
      <PaperTear
        lower={
          <>
            <Text variant="body" color="secondary" className={styles.message}>
              {message}
            </Text>
            {action}
          </>
        }
      >
        <ErrorArt kind={kind} />
        <PageHeader title={title} />
      </PaperTear>
    </div>
  );
}

/** The 403, 408/429 and 5xx pages. The 404 is `NotFoundPage`, printed on the same sheet. */
export function ErrorPage({
  kind,
  action,
}: {
  readonly kind: Exclude<ErrorArtKind, "notFound">;
  readonly action?: ReactNode;
}): JSX.Element {
  const { t } = useTranslation();
  return (
    <ErrorSheet
      kind={kind}
      title={t(`errorPage.${kind}.title`)}
      message={t(`errorPage.${kind}.message`)}
      action={action}
    />
  );
}
