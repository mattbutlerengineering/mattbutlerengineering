import { useTranslation } from "react-i18next";
import { Avatar, Button, Text } from "@mattbutlerengineering/rialto";
import styles from "./SignedInUser.module.css";

interface SignedInUserProps {
  /** The person's name, or their email when the account has no name. */
  readonly name: string | undefined;
  readonly onSignOut: () => void;
}

/** Who is signed in, and the way out for the next person at a shared computer (#15201). */
export function SignedInUser({ name, onSignOut }: SignedInUserProps) {
  const { t } = useTranslation();
  const signOut = (
    <Button variant="ghost" size="sm" className={styles.signOut} onClick={onSignOut}>
      {t("nav.items.signOut")}
    </Button>
  );
  if (!name) return signOut;
  return (
    <div role="group" aria-label={t("layout.signedInAs", { name })} className={styles.root}>
      <Text as="span" aria-hidden="true" className={styles.avatar}>
        <Avatar name={name} size="sm" title="" />
      </Text>
      <div className={styles.text}>
        <Text as="span" variant="caption" truncate className={styles.name} title={name}>
          {name}
        </Text>
        {signOut}
      </div>
    </div>
  );
}
