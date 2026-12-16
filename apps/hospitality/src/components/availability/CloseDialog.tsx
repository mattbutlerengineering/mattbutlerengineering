import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Alert, Button, Dialog, Text, useToast } from "@mattbutlerengineering/rialto";
import {
  type AvailabilityConfigState,
  type ClosureImpact,
  type ClosureResult,
  type DateRule,
} from "@mbe/types";
import { useClosureImpact, useClosureImpacts } from "../../hooks/useClosures.js";
import { useVenueFloorPlanSections } from "../../hooks/useFloorPlans.js";
import { useNow } from "../../hooks/useNow.js";
import { useTables } from "../../hooks/useTables.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { serviceMinuteOf } from "../../utils/service-day.js";
import {
  buildCloseRules,
  closedDates,
  closeFieldId,
  closureForm,
  decisionsReady,
  editAlongside,
  focusCloseField,
  inSeries,
  isUrgent,
  outcomeCounts,
  replacedSpecialDate,
  sameRequest,
  seriesForm,
  settleStartMinute,
  startMinutes,
  willHaveStepTwo,
  stepTwoNote,
  stepTwoNoteId,
  validateClose,
  type BookingChannel,
  type CloseField,
  type CloseForm,
} from "./close-draft.js";
import { closeButtonText, closeIncompleteText, closeToastText } from "./close-text.js";
import { combineImpacts } from "./add-dates-draft.js";
import { AlreadyClosedNotice } from "./AlreadyClosedNotice.js";
import { LeaveSaveDialog } from "./LeaveSaveDialog.js";
import { useCloseSession, type CloseSaved } from "./use-close-session.js";
import { useWinningChangeText } from "./use-winning-change-text.js";
import { FilledField } from "../form-chat/FilledField.js";
import { FormChatPanel } from "../form-chat/FormChatPanel.js";
import { FormChatToggle } from "../form-chat/FormChatToggle.js";
import { useFormChat } from "../form-chat/useFormChat.js";
import { createCloseChatAdapter } from "./close-chat-adapter.js";
import { CloseStepOne } from "./CloseStepOne.js";
import { CloseStepTwo } from "./CloseStepTwo.js";
import { GivenBackChoice } from "./GivenBackChoice.js";
import { outcomeLabel } from "./outcome-label.js";
import { sectionMembership } from "./section-membership.js";
import { sameEditedRow } from "./series-edit.js";
import styles from "./CloseDialog.module.css";

/**
 * After a save the dialog hands focus back to the control that opened it. When that control is
 * gone (the page re-rendered without it), focus would fall to the page body: put it on the main
 * region instead, once the dialog has left and its own restore has had its frame.
 */
export function settleFocusAfterSave(frames = 60) {
  requestAnimationFrame(() => {
    if (document.querySelector('[role="dialog"]') !== null && frames > 0) {
      settleFocusAfterSave(frames - 1);
      return;
    }
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active === null || active === document.body) {
        document.getElementById("main-content")?.focus();
      }
    });
  });
}

export interface CloseDialogProps {
  readonly venueId: string;
  readonly state: AvailabilityConfigState;
  readonly timezone: string;
  /** Today on the venue clock. */
  readonly today: string;
  /** Pre-filled "one date"; `null` starts on tonight. */
  readonly initialDate: string | null;
  /** Start on "One section" with this section chosen; a section the venue does not have is ignored. */
  readonly initialSectionId?: string;
  /** Pre-filled "Several dates" (the selection bar's Close…); wins over `initialDate`. */
  readonly initialDates?: readonly string[];
  /** Pre-filled "Date range" (`?close=<from>..<to>`); wins over `initialDate`. */
  readonly initialRange?: { readonly from: string; readonly to: string };
  /** Start with "Booking only: online" and "Until I reopen" (pause online booking). */
  readonly pauseOnline?: boolean;
  /**
   * Makes the closure an edit of the one date `initialDate` of this series (ux.md F-SER "Edit
   * this date"): What and the window start as the series has them, and When is fixed to that date.
   */
  readonly series?: DateRule;
  /**
   * Makes the closure an edit of this saved one-date, range or open-ended closure (ux.md F6
   * "Edit"): the form starts as the closure has it, Step 2 decides only on the bookings the new
   * dates close, and the saved closure is replaced in the same save.
   */
  readonly editing?: DateRule;
  /**
   * Called instead of the toast when the save told no guest anything, with the saved change, so
   * the caller can offer Undo for it.
   */
  readonly onSavedQuietly?: (saved: ClosureResult, title: string) => void;
  /** A Host's emergency close (ux.md F7): Whole venue and Tonight, shown as text and not editable. */
  readonly hostLocked?: boolean;
  /** Open on Tonight, armed: the Tonight popover's emergency close. Otherwise the date is asked first. */
  readonly startTonight?: boolean;
  readonly onClose: () => void;
  /** The closure was saved; called just before `onClose`. */
  readonly onSaved?: () => void;
}

function initialForm(props: CloseDialogProps): CloseForm {
  const { initialDate, initialDates, initialSectionId, pauseOnline, hostLocked, series, editing } =
    props;
  const { initialRange } = props;
  const { today } = props;
  if (editing) return closureForm(editing);
  if (series && initialDate) return seriesForm(series, initialDate);
  if (hostLocked) {
    return {
      what: { kind: "venue" },
      when: { kind: "tonight" },
      fromMinute: null,
      staffNote: "",
      guestMessage: "",
    };
  }
  return {
    what: pauseOnline
      ? { kind: "booking", types: ["online"] }
      : initialSectionId
        ? { kind: "section", sectionId: initialSectionId }
        : { kind: "venue" },
    when: pauseOnline
      ? { kind: "until-reopen", from: today }
      : initialRange
        ? { kind: "range", from: initialRange.from, to: initialRange.to }
        : initialDates && initialDates.length > 1
          ? { kind: "dates", dates: [...initialDates].sort() }
          : initialDates?.length === 1
            ? { kind: "date", date: initialDates[0]! }
            : initialDate
              ? { kind: "date", date: initialDate }
              : props.startTonight
                ? { kind: "tonight" }
                : { kind: "date", date: "" },
    fromMinute: null,
    staffNote: "",
    guestMessage: "",
  };
}

/** The button for a booking-only closure names the channels it pauses, not always "online". */
function pauseLabel(types: readonly BookingChannel[], t: TFunction): string {
  const only = types.length === 1 ? types[0] : undefined;
  if (only === "online") return t("availability.close.button.pause");
  if (only === "phone") return t("availability.close.button.pausePhone");
  if (only === "waitlist") return t("availability.close.button.pauseWaitlist");
  return t("availability.close.button.pauseBooking");
}

/**
 * Close, in two steps (ux.md F5): Step 1 says what, when and why with a live count of the
 * bookings it touches; Step 2, only when bookings are affected, makes the Manager decide
 * what happens to each group before anything is saved.
 */
export function CloseDialog(props: CloseDialogProps) {
  const { venueId, state, timezone, today, onClose } = props;
  const { t } = useTranslation();
  const format = useVenueFormat();
  const { toast } = useToast();
  const now = useNow();

  const sectionsRead = useVenueFloorPlanSections({ venueId });
  const tablesRead = useTables({ venueId, activeOnly: true, limit: 100 });
  const sections = useMemo(() => sectionsRead.data ?? [], [sectionsRead.data]);
  const membership = useMemo(() => sectionMembership(tablesRead.data ?? []), [tablesRead.data]);
  const sectionsStatus = sectionsRead.error
    ? "failed"
    : sectionsRead.data === undefined && sectionsRead.isLoading
      ? "loading"
      : "ready";

  const [form, setForm] = useState<CloseForm>(() => initialForm(props));
  // A section the dialog was opened for may not exist (a stale link): once the venue's sections
  // are known, no preselection is better than a choice that cannot be saved.
  const missingSection =
    props.initialSectionId !== undefined &&
    form.what.kind === "section" &&
    form.what.sectionId === props.initialSectionId &&
    sectionsStatus !== "loading" &&
    !sections.some((s) => s.id === props.initialSectionId);
  // Adjusted during render: `missingSection` turns false once the form reads the whole venue.
  if (missingSection) setForm((prev) => ({ ...prev, what: { kind: "venue" } }));
  // Focus opens on the date: the first thing the dialog asks. Where there is no date field (a
  // Host's Tonight), the dialog's own focus trap has already placed focus inside.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      document.getElementById(closeFieldId("when"))?.querySelector("input")?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const [step, setStep] = useState<1 | 2>(1);
  // Asked only when an edit gives back dates holding cancelled guests; like a Reopen, told by default.
  const [tellGivenBack, setTellGivenBack] = useState(true);
  const [invalid, setInvalid] = useState<CloseField | null>(null);
  const [startReset, setStartReset] = useState(false);

  const { series, editing } = props;
  const alongside = useMemo(() => (editing ? editAlongside(editing) : undefined), [editing]);
  // The saved closure is being replaced: it is not "already closed" ground, and a teammate who
  // changed or removed it since it was opened makes this edit void (the server refuses it too).
  const liveRules = editing
    ? state.config.dateRules.filter((r) => r.id !== editing.id)
    : state.config.dateRules;
  const liveRow = editing ? state.config.dateRules.find((r) => r.id === editing.id) : undefined;
  const editState = !editing
    ? null
    : !liveRow
      ? "gone"
      : sameEditedRow(liveRow, editing)
        ? null
        : "changed";
  // Several dates are one closure each; a preview keeps its own ids per date, apart from the
  // attempt's (the session's `ruleIdFor`), so a new attempt is not a new impact query.
  const [previewIds] = useState(() => new Map<string, string>());
  const idIn = (ids: Map<string, string>, key: string) => {
    if (!ids.has(key)) ids.set(key, crypto.randomUUID());
    return ids.get(key)!;
  };
  const several = form.when.kind === "dates";
  // The preview has its own id, fixed for the dialog: a new attempt (new `ruleId`) must not be a
  // new impact query, or Step 2 would lose the bookings it is deciding on until it refetched.
  const [previewId] = useState(() => crypto.randomUUID());
  const impactRules = useMemo(
    () =>
      buildCloseRules(
        { ...form, staffNote: "", guestMessage: "" },
        (date) => (several ? idIn(previewIds, date) : previewId),
        today,
        membership
      ).map((r) => inSeries(r, series)!),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the id maps never change
    [form, previewId, today, series, several, membership]
  );
  const impactRule = several ? null : (impactRules[0] ?? null);
  const impactQuery = useClosureImpact({ venueId, rule: impactRule, alongside });
  const impactsQuery = useClosureImpacts({ venueId, rules: several ? impactRules : [] });
  const perDate = impactsQuery.data;
  const combined = useMemo(() => (perDate ? combineImpacts(perDate) : undefined), [perDate]);
  const impact: ClosureImpact | null | undefined = several
    ? impactRules.length > 0
      ? combined
      : null
    : impactRule
      ? impactQuery.data
      : null;
  const impactLoading = several ? impactsQuery.isLoading : impactQuery.isLoading;
  const impactError = several ? impactsQuery.error : impactQuery.error;
  const refetchImpact = () => void (several ? impactsQuery.refetch() : impactQuery.refetch());
  const groups = impact?.groups ?? [];
  const givenBack = editing ? impact?.givenBack : undefined;
  const rulesOf = (idFor: (date: string) => string) =>
    buildCloseRules(form, idFor, today, membership).map((r) => inSeries(r, series)!);
  const session = useCloseSession({
    venueId,
    rules: state.config.dateRules,
    version: state.version,
    several,
    impacts: several ? perDate : impact ? [impact] : undefined,
    refetch: async () => (several ? impactsQuery.refetch() : impactQuery.refetch()),
    rulesOf,
    alongside,
    tellGivenBack: givenBack ? tellGivenBack : undefined,
    onSaved: (saved) => onSaved(saved),
    onClose,
  });
  const { attempts, state: sessionState } = session;
  const { earlier } = attempts;
  const savedEarlier = earlier !== undefined;
  const isPending = session.isPending || sessionState.kind === "sending";
  // The ids on screen only name the rules (the draft's count, the notice above); the ones that are
  // sent come from the session, per attempt: a date's own for several, the attempt's for one.
  const rules = rulesOf((date) => (several ? date : attempts.ruleId));
  const rule = rules[0] ?? null;
  const services = state.config.venueServices.filter((s) => !s.archivedAt);
  const { what } = form;
  const sectionName =
    what.kind === "section" ? sections.find((s) => s.id === what.sectionId)?.name : undefined;

  const startsOn = rule?.startsOn ?? today;
  // Special hours anywhere in the closure's dates (a range or a repeat too) are replaced by it.
  const replacedDate =
    form.what.kind !== "booking"
      ? (rules.map((r) => replacedSpecialDate(liveRules, r)).find((d) => d !== null) ?? null)
      : null;
  // Read every day the closure covers: a time must mean the same on all of them.
  const closedOn = rules.length > 0 ? rules.flatMap(closedDates) : [startsOn];
  const startOptions = startMinutes(
    state.config,
    timezone,
    closedOn,
    form.fromMinute,
    // Only a closure of today alone starts no earlier than now; any other date has its own hours.
    closedOn.length === 1 && closedOn[0] === today
      ? serviceMinuteOf(now, timezone, today)
      : undefined
  );

  const stepTwo = willHaveStepTwo(groups, givenBack);
  // Until the dates are complete the primary names what is missing, and stays off.
  const incomplete = closeIncompleteText(form, t);
  const targetName =
    what.kind === "service"
      ? services.find((s) => s.id === what.serviceId)?.name
      : what.kind === "section"
        ? sectionName
        : undefined;
  const fullDate = (date: string) =>
    format.formatCalendarDate(date, { weekday: "short", month: "short", day: "numeric" });

  const { choices } = session;
  const winnerText = useWinningChangeText(session.winner?.change ?? null);
  const leave = () => attempts.leave(isPending);
  const edit = (changed: CloseForm) => {
    const next = settleStartMinute(form, changed, state.config, timezone, today);
    setStartReset(next.fromMinute !== changed.fromMinute);
    if (!sameRequest(next, form)) {
      // A new request: the decisions are void and the attempt ids start over.
      session.reset();
      attempts.restart();
    } else {
      // A lost response then an edit to the message or a decision: see `useSaveAttempts`.
      session.edited(form, next);
    }
    setForm(next);
    setInvalid(null);
    attempts.setDirty(true);
  };

  // A new closure only: a Host's emergency close, a series date and an edit start from a request
  // that is not the chat's to rewrite.
  const chatEnabled = !props.hostLocked && series === undefined && editing === undefined;
  const chatAdapter = createCloseChatAdapter({
    form,
    today,
    t,
    services: services.map(({ id, name }) => ({ id, name })),
    busy: isPending,
    onChange: edit,
  });
  const chat = useFormChat(chatAdapter, venueId);

  const next = () => {
    const problem = validateClose(form, today);
    setInvalid(problem);
    if (problem) return focusCloseField(problem);
    if (stepTwo) setStep(2);
    else void session.submit();
  };

  const onSaved = (saved: CloseSaved) => {
    if (!rule) return;
    const { cancel, move, keep_notify } = saved.outcomes;
    const notified = cancel + move + keep_notify;
    const givenBackTold = saved.result?.givenBackNotified ?? 0;
    // A repeat's From date may not be one of its days.
    const firstDate = closedDates(rule)[0] ?? startsOn;
    const date = fullDate(firstDate);
    const title = closeToastText(
      { form, date: firstDate, count: rules.length, name: targetName },
      saved.outcomes,
      t,
      format
    );
    if (props.onSavedQuietly && saved.result && notified === 0 && givenBackTold === 0) {
      // A save that told no guest is one History can revert: the caller offers Undo.
      props.onSavedQuietly(saved.result, title);
    } else {
      toast({
        title:
          notified === 0 && givenBackTold > 0
            ? t("availability.close.edit.toastTold", { date, count: givenBackTold })
            : title,
        variant: "success",
      });
    }
    props.onSaved?.();
    onClose();
    settleFocusAfterSave();
  };

  const counts = outcomeCounts(groups, choices);
  const urgent = isUrgent(
    { startsOn, endsOn: rule?.endsOn, repeat: rule?.repeat, fromMinute: form.fromMinute },
    today,
    serviceMinuteOf(now, timezone, today)
  );
  // Guests are only told right away when something tells them: a booking group or the given-back choice.
  const showStepTwoNote = step === 2 && (groups.length > 0 || (givenBack && tellGivenBack));
  const impactFailed = impactError !== null;
  // Step 2 decides on bookings it must be showing: with none loaded, `groups` is empty and the
  // choices would read as complete.
  const primaryDisabled =
    savedEarlier ||
    session.committed ||
    editState !== null ||
    (step === 2
      ? !impact || !decisionsReady(groups, choices)
      : impactLoading || impactFailed || incomplete !== null);
  const label =
    step === 1 && incomplete !== null
      ? incomplete
      : step === 2
        ? groups.length === 0
          ? t("availability.close.edit.save")
          : outcomeLabel(counts, t)
        : stepTwo
          ? t("availability.close.next")
          : editing
            ? t("availability.close.edit.save")
            : form.what.kind === "booking"
              ? pauseLabel(form.what.types, t)
              : several
                ? t("availability.close.button.closeMany", {
                    count: form.when.kind === "dates" ? form.when.dates.length : 0,
                  })
                : closeButtonText({ form, date: startsOn, name: targetName }, t, format);

  return (
    <>
      <Dialog
        open
        onClose={leave}
        title={
          editing
            ? t("availability.close.edit.title")
            : props.pauseOnline
              ? t("availability.close.button.pause")
              : what.kind === "booking"
                ? t("availability.close.titleBooking")
                : targetName
                  ? t("availability.close.titleTarget", { target: targetName })
                  : t("availability.close.title")
        }
        description={
          savedEarlier || (step === 1 && !stepTwo)
            ? undefined
            : t("availability.close.step", { step })
        }
        footer={
          savedEarlier ? (
            <div className={styles.footer}>
              <Button variant="primary" onClick={attempts.finish}>
                {t("availability.close.savedEarlier.done")}
              </Button>
            </div>
          ) : (
            <div className={styles.footer}>
              {showStepTwoNote && (
                <Text
                  id={stepTwoNoteId}
                  variant="caption"
                  color="secondary"
                  className={styles.footerNote}
                >
                  {stepTwoNote(decisionsReady(groups, choices), t)}
                </Text>
              )}
              <Button
                variant="secondary"
                disabled={isPending}
                onClick={step === 2 ? () => setStep(1) : leave}
              >
                {step === 2 ? t("availability.close.back") : t("availability.close.cancel")}
              </Button>
              <Button
                variant="primary"
                data-testid="close-primary"
                aria-describedby={showStepTwoNote ? stepTwoNoteId : undefined}
                onClick={step === 2 ? () => void session.submit() : next}
                isLoading={isPending}
                disabled={primaryDisabled}
              >
                {label}
              </Button>
            </div>
          )
        }
      >
        {earlier && (
          // The first attempt's choices are what applied: the form, which may show later edits,
          // and any failure of the attempts after it, are not the outcome. Never invite a retry.
          <Alert variant="info" title={t("availability.close.savedEarlier.title")}>
            {earlier.summary
              ? t("availability.close.savedEarlier.body", { summary: earlier.summary })
              : t("availability.close.savedEarlier.bodyPlain")}
          </Alert>
        )}
        {!savedEarlier && editState && (
          <Alert variant="warning" title={t("alertTitle.closureOutOfDate")}>
            {t(`availability.close.edit.${editState}`)}
          </Alert>
        )}
        {!savedEarlier && session.failure && (
          <Alert variant="error" title={t("availability.close.saveError")}>
            {session.failure}
            {session.winner && <Text variant="body">{winnerText}</Text>}
          </Alert>
        )}
        {!savedEarlier && step === 1 && props.pauseOnline && form.when.kind === "until-reopen" && (
          <Alert variant="info" title={t("alertTitle.closureNoEnd")}>
            {t("availability.close.pauseOnline.noEndHint")}
          </Alert>
        )}
        {!savedEarlier && step === 1 && chatEnabled && (
          <>
            {chat.available && (
              <div>
                <FormChatToggle chat={chat} />
              </div>
            )}
            <FormChatPanel
              chat={chat}
              adapter={chatAdapter}
              venueId={venueId}
              tables={[]}
              date={today}
            />
          </>
        )}
        {!savedEarlier && step === 1 && (
          <AlreadyClosedNotice
            rules={liveRules}
            draft={several ? rules : rule}
            services={services}
            today={today}
          />
        )}
        {/* A save in flight sends what was chosen: no control may change it meanwhile. */}
        <fieldset
          className={styles.lock}
          disabled={isPending}
          hidden={savedEarlier}
          data-testid="close-fields"
        >
          {step === 1 ? (
            <FilledField filled={chat.marks.count > 0} label={t("availability.close.title")}>
              <CloseStepOne
                form={form}
                onChange={edit}
                services={services}
                sections={sections}
                today={today}
                impact={impact}
                impactLoading={impactLoading}
                impactFailed={impactFailed}
                onRetryImpact={refetchImpact}
                replacedDate={replacedDate}
                invalid={invalid}
                locked={props.hostLocked}
                dateLocked={series !== undefined}
                closureEdit={editing !== undefined}
                startOptions={startOptions}
                startReset={startReset}
              />
            </FilledField>
          ) : (
            <>
              {impact && groups.length > 0 && (
                <CloseStepTwo
                  venueId={venueId}
                  impact={impact}
                  choices={choices}
                  urgent={urgent}
                  guestMessage={form.guestMessage}
                  onChoose={(key, choice) => {
                    session.setChoice(key, choice);
                    attempts.setDirty(true);
                  }}
                />
              )}
              {givenBack && (
                <GivenBackChoice
                  guests={givenBack.guests}
                  tell={tellGivenBack}
                  onChange={(tell) => {
                    session.edited(tellGivenBack, tell);
                    setTellGivenBack(tell);
                    attempts.setDirty(true);
                  }}
                />
              )}
              {!impact && impactFailed && (
                <Text variant="body" color="secondary">
                  {t("availability.close.step2.loadFailed")}
                </Text>
              )}
              {!impact && !impactFailed && (
                <Text variant="body" color="secondary">
                  {t("availability.close.step2.loading")}
                </Text>
              )}
            </>
          )}
        </fieldset>
      </Dialog>
      <LeaveSaveDialog attempts={attempts} />
    </>
  );
}
