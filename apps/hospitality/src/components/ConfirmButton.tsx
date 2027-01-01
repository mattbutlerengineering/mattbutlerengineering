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
  const isLocked =
    button.disabled === true ||
    button["aria-disabled"] === true ||
    button["aria-disabled"] === "true";
  // The button can lock behind an open question, e.g. a booking that starts to confirm by itself.
  if (asking && isLocked) setAsking(false);

  return (
    <>
      <Button {...button} onClick={() => !isLocked && setAsking(true)} />
      <ConfirmDialog
        open={asking && !isLocked}
        variant="destructive"
        title={ask.title}
        description={ask.description}
        confirmLabel={ask.confirmLabel}
        cancelLabel={ask.keepLabel}
        onConfirm={() => {
          // Still on screen while it fades out.
          if (isLocked || !asking) return;
          setAsking(false);
          onConfirm();
        }}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}
