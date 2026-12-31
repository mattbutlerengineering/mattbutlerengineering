import { Spinner } from "@mattbutlerengineering/rialto";
import styles from "../App.module.css";

/** The whole screen while sign-in settles or a page's code arrives. */
export function LoadingScreen() {
  return (
    <div className={styles.loginContainer}>
      <Spinner size="lg" label="Loading" />
    </div>
  );
}
