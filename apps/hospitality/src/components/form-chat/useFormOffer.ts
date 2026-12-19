import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { applyFormPatch } from "./apply-form-patch.js";
import { describeErrors } from "./describe-errors.js";
import type { FormChatAdapter } from "./form-chat-adapter.js";
import { takeFormOffer } from "./form-offer.js";
import type { FormChat } from "./useFormChat.js";
import { useLatest } from "./useLatest.js";

/**
 * Applies the patch the global chat offered (#12620) when this form opens, through the same gate
 * and adapter the docked chat uses, and marks what it set. Returns one line for the form to show
 * in a live region: what was filled, or what did not fit. Nothing is saved here.
 */
export function useFormOffer(adapter: FormChatAdapter, chat: FormChat): string | null {
  const { t } = useTranslation();
  const [note, setNote] = useState<string | null>(null);
  // Only a form opened by an offer reports a count; the docked chat has its own summary.
  const [applied, setApplied] = useState(false);
  // The form's state is read when the check finishes, not when it started.
  const latest = useLatest({ adapter, chat, t });

  useEffect(() => {
    const data = takeFormOffer(latest().adapter.form);
    if (data === null) return;
    const { adapter: current } = latest();
    const before = current.draftOf();
    void applyFormPatch(current, before, { form: current.form, data }).then((outcome) => {
      const { adapter: now, chat: nowChat, t: nowT } = latest();
      if (outcome.kind === "applied") {
        // eslint-disable-next-line @eslint-react/dom-no-flush-sync -- one commit, once, on open
        flushSync(() => {
          now.commit(outcome.data);
          nowChat.marks.noteCommit(before);
        });
        setApplied(true);
        return;
      }
      setNote(
        outcome.kind === "rejected"
          ? nowT("formChat.rejected", { errors: describeErrors(outcome.errors, nowT) })
          : nowT("formChat.couldNotCheck")
      );
    });
  }, []);

  const count = chat.marks.count;
  if (note !== null) return note;
  return applied && count > 0 ? t("formChat.filledSummary", { count }) : null;
}
