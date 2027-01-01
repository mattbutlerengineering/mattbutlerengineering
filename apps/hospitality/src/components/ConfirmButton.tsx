import { useState } from "react";
import { Button, ConfirmDialog, type ButtonProps } from "@mattbutlerengineering/rialto";

export interface ConfirmButtonProps extends Omit<ButtonProps, "onClick"> {
  /** The question: the title names the thing, the description says what happens to it. */
  readonly ask: {
    readonly title: string;
    readonly description: string;
    readonly confirmLabel: string;
    readonly keepLabel: string;
  };
  readonly onConfirm: () => void;
}

/** A button whose action cannot be taken back: it asks before it acts (ADR-099). */
export function ConfirmButton({ ask, onConfirm, ...button }: ConfirmButtonProps) {
  const [asking, setAsking] = useState(false);
  const isBlocked = button["aria-disabled"] === true || button["aria-disabled"] === "true";

  return (
    <>
      <Button {...button} onClick={() => !isBlocked && setAsking(true)} />
      <ConfirmDialog
        open={asking}
        variant="destructive"
        title={ask.title}
        description={ask.description}
        confirmLabel={ask.confirmLabel}
        cancelLabel={ask.keepLabel}
        onConfirm={() => {
          setAsking(false);
          onConfirm();
        }}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}
