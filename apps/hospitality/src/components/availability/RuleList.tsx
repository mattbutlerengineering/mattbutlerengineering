import { Fragment, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Heading } from "@mattbutlerengineering/rialto";
import styles from "./RuleList.module.css";

interface DatedRule {
  readonly id: string;
  readonly startsOn: string;
  /** None: until someone reopens it. */
  readonly endsOn?: string | null | undefined;
}

interface RuleListProps<Rule extends DatedRule> {
  readonly rules: readonly Rule[];
  /** The service night now: a rule for a night still running is not over at midnight. */
  readonly serviceDate: string;
  /** One rule's `<li>`. */
  readonly children: (rule: Rule) => ReactNode;
}

/**
 * Closures and blocks: the ones in force or still to come, soonest first, then the ones that are
 * over, newest first. Those stay in view, since they can still have guests to call.
 */
export function RuleList<Rule extends DatedRule>({
  rules,
  serviceDate,
  children,
}: RuleListProps<Rule>) {
  const { t } = useTranslation();
  const isOver = (rule: Rule) => !!rule.endsOn && rule.endsOn < serviceDate;
  const soonestFirst = [...rules].sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  const current = soonestFirst.filter((rule) => !isOver(rule));
  const past = soonestFirst.filter(isOver).reverse();
  const items = (list: readonly Rule[]) =>
    list.map((rule) => <Fragment key={rule.id}>{children(rule)}</Fragment>);

  return (
    <>
      {current.length > 0 && <ul className={styles.list}>{items(current)}</ul>}
      {past.length > 0 && (
        <>
          <Heading level={2} size={5}>
            {t("availabilityV2.common.past")}
          </Heading>
          <ul className={styles.list} aria-label={t("availabilityV2.common.past")}>
            {items(past)}
          </ul>
        </>
      )}
    </>
  );
}
