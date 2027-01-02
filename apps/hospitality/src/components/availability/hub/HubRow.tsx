import { useId } from "react";
import { Link } from "react-router";
import { Button, Heading, Tag, Text } from "@mattbutlerengineering/rialto";
import { OPENED_FROM_HUB } from "../opened-from-hub.js";
import type { HubRowText } from "./hub-row-text.js";
import { HubRuleDetails } from "./HubRuleDetails.js";
import { ChipBeside } from "../../../resource-identity/ChipBeside.js";
import { identityProps } from "../../../resource-identity/identity-props.js";
import type { ResourceId } from "../../../resource-identity/registry.js";
import styles from "./Hub.module.css";

/** The resource each of the hub's five rows is about, in row order. */
const ROW_RESOURCE: Readonly<Record<HubRowText["row"], ResourceId>> = {
  1: "regularHours",
  2: "seasonalHours",
  3: "dateException",
  4: "closure",
  5: "bookingRules",
};

/** A row's one action: where it goes, the word on it, and its name out of context. */
export interface HubRowAction {
  readonly to: string;
  /** "Edit". */
  readonly label: string;
  /** "Edit Regular hours": the label first, so the spoken name starts with the visible one. */
  readonly name: string;
}

/** A second action that changes something in place, beside the row's link: Resume on row 4. */
export interface HubRowButton {
  readonly label: string;
  readonly name: string;
  readonly onClick: () => void;
}

export interface HubRowProps {
  readonly text: HubRowText;
  /** `null` when the viewer has nothing to do on this row. */
  readonly action: HubRowAction | null;
  /** Where a service's line goes; `null` leaves every line plain text (a Host). */
  readonly serviceTo: ((venueServiceId: string) => string) | null;
  /** "decides Dec 24" on the row that decided the checked date, else `null`. */
  readonly marker: string | null;
  readonly button?: HubRowButton | null;
}

/**
 * One of the hub's five rows (availability-hub ux.md, "Hub"): its title, the lines that say what
 * is set, and at most one action. The date check's marker is text beside the title, so it is read
 * out and does not rest on colour.
 */
export function HubRow({ text, action, serviceTo, marker, button }: HubRowProps) {
  const titleId = useId();
  // Two lines can read the same, so a line is keyed by its rule, else by its place in the row.
  const lines = text.lines.map((line, index) => ({ line, key: line.ruleId ?? `line-${index}` }));
  return (
    <li
      className={styles.row}
      aria-labelledby={titleId}
      data-testid={`hub-row-${text.row}`}
      data-decides={marker ? "" : undefined}
      {...identityProps(ROW_RESOURCE[text.row])}
    >
      <div className={styles.rowHead}>
        <Heading level={3} size={6} id={titleId}>
          <ChipBeside resource={ROW_RESOURCE[text.row]}>{text.title}</ChipBeside>
        </Heading>
        {marker && <Tag>{marker}</Tag>}
      </div>
      {/* Before the lines: focus returning from an editor lands on the row's first control, Edit. */}
      <div className={styles.rowActions}>
        {button && (
          <Button variant="ghost" aria-label={button.name} onClick={button.onClick}>
            {button.label}
          </Button>
        )}
        {action && (
          <Link
            to={action.to}
            state={OPENED_FROM_HUB}
            aria-label={action.name}
            className={styles.link}
          >
            {action.label}
          </Link>
        )}
      </div>
      <div className={styles.rowBody}>
        {text.detail && <HubRuleDetails detail={text.detail} serviceTo={serviceTo} />}
        {lines.length > 0 && (
          <ul className={styles.lines}>
            {lines.map(({ line, key }) => (
              <li key={key}>
                {serviceTo && line.venueServiceId ? (
                  <Link
                    to={serviceTo(line.venueServiceId)}
                    state={OPENED_FROM_HUB}
                    className={styles.link}
                  >
                    {line.text}
                  </Link>
                ) : (
                  <Text variant="body" color="secondary">
                    {line.text}
                  </Text>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}
