import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Button,
  Alert,
  Checkbox,
  Collapsible,
  DatePicker,
  Input,
  Radio,
  RadioGroup,
  Select,
  Skeleton,
  SkeletonGroup,
  Stack,
  Tag,
  Text,
  TextArea,
} from "@mattbutlerengineering/rialto";
import {
  GUEST_MESSAGE_MAX_LENGTH,
  MAX_CLOSURE_BATCH,
  type ClosureImpact,
  type FloorPlanSection,
  type VenueService,
} from "@mbe/types";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { addDays } from "../../utils/service-day.js";
import { WEEK_STARTS_ON } from "./calendar-dates.js";
import { minuteText } from "./closure-band.js";
import {
  closeFieldId,
  closeWhenId,
  firstDateOf,
  guestDateOf,
  toggleDate,
  type BookingChannel,
  type CloseForm,
  type CloseWhat,
  type CloseWhen,
} from "./close-draft.js";
import { holidaysWithin } from "./holidays.js";
import { useHolidayCountry, useHolidayNames } from "./use-holidays.js";
import styles from "./CloseDialog.module.css";

const CHANNELS: readonly BookingChannel[] = ["online", "phone", "waitlist"];
const SUGGESTIONS = ["private", "weather", "holiday"] as const;
/** 2026-01-04 is a Sunday; weekday index n is that date plus n days. */
/**
 * Whether a date field's change came from the field itself (Enter on a typed date) or its
 * calendar (a pick), read when the change is made. A typed date read on blur is neither: focus is
 * on its way to where the Manager sent it, and must stay there.
 */
function changedInField(id: string): boolean {
  const active = document.activeElement;
  return active !== null && (active.id === id || active.closest('[role="grid"]') !== null);
}

/** Two frames on: after the calendar has closed and handed focus back. */
const afterCalendar = (run: () => void) => requestAnimationFrame(() => requestAnimationFrame(run));

/**
 * Restore focus after the calendar closes only if focus was actually dropped (body/root) or is
 * still sitting inside a calendar grid. If the user or a keyboard action already moved focus to
 * another field before the two animation frames elapsed, leave it there.
 */
function refocusIfLost(getTarget: () => HTMLElement | null): void {
  afterCalendar(() => {
    const active = document.activeElement;
    if (
      active === null ||
      !active.isConnected ||
      active === document.body ||
      active === document.documentElement ||
      active.closest('[role="grid"]') !== null
    ) {
      getTarget()?.focus();
    }
  });
}

const SUNDAY = "2026-01-04";
const ALL_DAY = "all";

export interface CloseStepOneProps {
  readonly form: CloseForm;
  readonly onChange: (form: CloseForm) => void;
  readonly services: readonly VenueService[];
  /** The venue's floor-plan sections, which One section chooses from. */
  readonly sections: readonly FloorPlanSection[];
  readonly today: string;
  /** `true` while the impact lookup is in flight. */
  readonly impactLoading: boolean;
  readonly impactFailed: boolean;
  /** Asks the bookings check again after it failed; Close waits on its answer. */
  readonly onRetryImpact?: () => void;
  readonly impact: ClosureImpact | null | undefined;
  /** Dates in the closure that already carry special hours. */
  readonly replacedDate: string | null;
  readonly invalid: "what" | "when" | "guestMessage" | null;
  /** A Host's emergency close: What and When are fixed to the whole venue, tonight. */
  readonly locked?: boolean;
  /** An edit of one date of a series: When is fixed to that single date (the engine applies it on its start only). */
  readonly dateLocked?: boolean;
  /** An edit of a saved closure: it stays one date, a range or open-ended, so no Tonight, Several dates or Repeats. */
  readonly closureEdit?: boolean;
  /** The start times the Time select offers, including after midnight on an overnight day. */
  readonly startOptions: readonly number[];
  /** The last edit turned a time before opening into All day. */
  readonly startReset: boolean;
}

function whenKindDefaults(kind: CloseWhen["kind"], carried: string, today: string): CloseWhen {
  switch (kind) {
    case "tonight":
      return { kind };
    // One date and Several dates keep no date until one is chosen.
    case "date":
      return { kind, date: carried };
    case "dates":
      return { kind, dates: carried === "" ? [] : [carried] };
    case "range":
      return { kind, from: carried || today, to: "" };
    case "repeats":
      return { kind, weekdays: [], from: carried || today, to: "" };
    default:
      return { kind: "until-reopen", from: carried || today };
  }
}

function whatKindDefaults(
  kind: string,
  services: readonly VenueService[],
  sections: readonly FloorPlanSection[]
): CloseWhat {
  if (kind === "service") return { kind, serviceId: services[0]?.id ?? "" };
  if (kind === "section") return { kind, sectionId: sections[0]?.id ?? "" };
  if (kind === "booking") return { kind, types: ["online"] };
  return { kind: "venue" };
}

export function CloseStepOne(props: CloseStepOneProps) {
  const { form, onChange, services, sections, today, impact, impactLoading, impactFailed } = props;
  const { t } = useTranslation();
  const format = useVenueFormat();
  const patch = (next: Partial<CloseForm>) => onChange({ ...form, ...next });
  const { what, when } = form;
  const tomorrow = addDays(today, 1);
  const country = useHolidayCountry();
  const holidayChips = useMemo(
    () => (country ? holidaysWithin(country, today) : []),
    [country, today]
  );
  // What the one-line summary says; the choices open on "Change".
  const [whatOpen, setWhatOpen] = useState(false);
  const whatShown = whatOpen || props.invalid === "what";
  // A note already written stays in view.
  const [noteOpen, setNoteOpen] = useState(() => form.staffNote !== "" || form.guestMessage !== "");
  // The one line What collapses to.
  const whatSummary =
    what.kind === "service"
      ? t("availability.close.what.summaryService", {
          name: services.find((s) => s.id === what.serviceId)?.name ?? "",
        })
      : what.kind === "section"
        ? t("availability.close.what.summarySection", {
            name: sections.find((s) => s.id === what.sectionId)?.name ?? "",
          })
        : what.kind === "booking"
          ? t("availability.close.what.summaryBooking")
          : t("availability.close.what.venue");
  // Trimmed, like validateForm: what blocks Next is what the field flags.
  const messageError = form.guestMessage.trim().length > GUEST_MESSAGE_MAX_LENGTH;

  const fullDate = (date: string) =>
    format.formatCalendarDate(date, { weekday: "short", month: "short", day: "numeric" });
  // `typed`: the date can be typed as well as picked (walkthroughs 11 and 12 type it). The
  // calendar then opens on ArrowDown or its button, on the venue's month while the field is empty.
  const dateField = (
    label: string,
    value: string,
    set: (v: string, refocus: boolean) => void,
    min = today,
    typed = false
  ) => {
    const id = `close-date-${label.replace(/\W+/g, "-")}`;
    return (
      <DatePicker
        id={id}
        label={label}
        value={value || null}
        min={min}
        editable={typed}
        defaultMonth={min}
        locale={format.locale}
        weekStartsOn={WEEK_STARTS_ON}
        onChange={(v) => {
          // A pick closes the calendar: hand focus back to the field, not to the body.
          const refocus = changedInField(id);
          set(v ?? "", refocus);
          if (refocus) refocusIfLost(() => document.getElementById(id));
        }}
      />
    );
  };
  const firstDate = firstDateOf(when, today);
  const guestDate = guestDateOf(when, today);
  // One date on a holiday: the holiday chip names it ("Closed for Thanksgiving").
  const oneDate = when.kind === "tonight" || when.kind === "date" ? firstDate : null;
  const holidays = useHolidayNames(useMemo(() => (oneDate ? [oneDate] : []), [oneDate]));
  const holiday = oneDate ? holidays.get(oneDate) : undefined;

  // What the guest reads on the calendar: a closure from a set time, or of one service, is not
  // "Closed" for the whole day.
  const from = form.fromMinute === null ? null : minuteText(form.fromMinute, t, format);
  const service = what.kind === "service" ? services.find((s) => s.id === what.serviceId) : null;
  const section =
    what.kind === "section" ? sections.find((s) => s.id === what.sectionId) : undefined;
  const status = service
    ? t(
        from === null
          ? "availability.close.status.serviceClosed"
          : "availability.close.status.serviceClosedFrom",
        { service: service.name, time: from }
      )
    : section
      ? t(
          from === null
            ? "availability.close.status.sectionClosed"
            : "availability.close.status.sectionClosedFrom",
          { section: section.name, time: from }
        )
      : t(
          from === null
            ? "availability.close.status.closed"
            : "availability.close.status.closedFrom",
          { time: from }
        );

  return (
    <Stack gap="md">
      {props.locked && (
        <dl className={styles.locked}>
          <dt>{t("availability.close.what.label")}</dt>
          <dd>{t("availability.close.what.venue")}</dd>
          <dt>{t("availability.close.when.label")}</dt>
          <dd>{t("availability.close.when.tonight")}</dd>
        </dl>
      )}
      {!props.locked && (
        <>
          {props.dateLocked && when.kind === "date" ? (
            <dl className={styles.locked}>
              <dt>{t("availability.close.when.label")}</dt>
              <dd>{fullDate(when.date)}</dd>
            </dl>
          ) : (
            <>
              <Select
                label={t("availability.close.when.label")}
                value={when.kind}
                options={[
                  ...(props.closureEdit
                    ? []
                    : [{ value: "tonight", label: t("availability.close.when.tonight") }]),
                  { value: "date", label: t("availability.close.when.date") },
                  ...(props.closureEdit
                    ? []
                    : [{ value: "dates", label: t("availability.close.when.dates") }]),
                  { value: "range", label: t("availability.close.when.range") },
                  ...(props.closureEdit
                    ? []
                    : [{ value: "repeats", label: t("availability.close.when.repeats") }]),
                  { value: "until-reopen", label: t("availability.close.when.untilReopen") },
                ]}
                onChange={(kind) =>
                  patch({ when: whenKindDefaults(kind as CloseWhen["kind"], firstDate, today) })
                }
              />
              <div
                className={styles.row}
                role="group"
                aria-label={t("availability.close.when.quickDates")}
              >
                <div className={styles.chips}>
                  {!props.closureEdit && (
                    <Tag
                      selected={when.kind === "tonight"}
                      onClick={() => patch({ when: { kind: "tonight" } })}
                    >
                      {t("availability.close.when.tonight")}
                    </Tag>
                  )}
                  <Tag
                    selected={when.kind === "date" && when.date === tomorrow}
                    onClick={() => patch({ when: { kind: "date", date: tomorrow } })}
                  >
                    {t("availability.close.when.tomorrow")}
                  </Tag>
                </div>
                {holidayChips.length > 0 && (
                  <Select
                    label={t("availability.close.when.holidayLabel")}
                    placeholder={t("availability.close.when.holidayPlaceholder")}
                    value={
                      when.kind === "date"
                        ? (holidayChips.find((h) => h.date === when.date)?.date ?? "")
                        : ""
                    }
                    options={holidayChips.map((h) => ({
                      value: h.date,
                      label: t("availability.close.when.holidayChip", {
                        name: t(`availabilitySpecial.holidays.name.${h.id}`),
                        date: fullDate(h.date),
                      }),
                    }))}
                    onChange={(date) => patch({ when: { kind: "date", date } })}
                  />
                )}
              </div>
              <div className={styles.row} id={closeWhenId(when, false)}>
                {when.kind === "date" &&
                  dateField(
                    t("availability.close.when.dateLabel"),
                    when.date,
                    (date) => patch({ when: { kind: "date", date } }),
                    today,
                    true
                  )}
                {/* A date, then an end: that is a range, so the Manager need not pick the kind first. */}
                {when.kind === "date" &&
                  when.date !== "" &&
                  dateField(
                    t("availability.close.when.endOptionalLabel"),
                    "",
                    (to, refocus) => {
                      if (!to) return;
                      patch({ when: { kind: "range", from: when.date, to } });
                      // The End field becomes the range's To: keep focus on it, not on the body.
                      if (!refocus) return;
                      afterCalendar(() =>
                        document
                          .getElementById(closeFieldId("when"))
                          ?.querySelectorAll("input")[1]
                          ?.focus()
                      );
                    },
                    addDays(when.date, 1),
                    true
                  )}
                {when.kind === "until-reopen" &&
                  dateField(t("availability.close.when.startingLabel"), when.from, (from) =>
                    patch({ when: { kind: "until-reopen", from } })
                  )}
                {when.kind === "dates" && (
                  <Stack gap="xs">
                    <DatePicker
                      label={t("availability.close.when.addDateLabel")}
                      value={null}
                      min={today}
                      locale={format.locale}
                      weekStartsOn={WEEK_STARTS_ON}
                      onChange={(v) =>
                        v && !when.dates.includes(v)
                          ? patch({ when: { kind: "dates", dates: toggleDate(when.dates, v) } })
                          : undefined
                      }
                    />
                    <div
                      className={styles.chips}
                      role="list"
                      aria-label={t("availability.close.when.picked")}
                    >
                      {when.dates.map((date) => (
                        <div role="listitem" key={date}>
                          <Tag
                            dismissible
                            onDismiss={() =>
                              patch({
                                when: { kind: "dates", dates: toggleDate(when.dates, date) },
                              })
                            }
                          >
                            {fullDate(date)}
                          </Tag>
                        </div>
                      ))}
                    </div>
                    <Text variant="caption" color="secondary">
                      {t("availability.close.when.datesHint", { max: MAX_CLOSURE_BATCH })}
                    </Text>
                  </Stack>
                )}
                {(when.kind === "range" || when.kind === "repeats") && (
                  <>
                    {/* A From picked past To carries To with it: a range never reads backwards. */}
                    {dateField(t("availability.close.when.fromLabel"), when.from, (from) =>
                      patch({
                        when: { ...when, from, to: when.to && when.to < from ? from : when.to },
                      })
                    )}
                    {/* To starts no earlier than From, and so opens on From's month. */}
                    {dateField(
                      t("availability.close.when.toLabel"),
                      when.to,
                      (to) => patch({ when: { ...when, to } }),
                      when.from && when.from > today ? when.from : today
                    )}
                  </>
                )}
              </div>
              {when.kind === "repeats" && (
                <fieldset className={styles.weekdays} id={closeWhenId(when, true)}>
                  <legend className={styles.legend}>{t("availability.close.when.weekdays")}</legend>
                  {[1, 2, 3, 4, 5, 6, 0].map((day) => (
                    <Checkbox
                      key={day}
                      label={format.formatCalendarDate(addDays(SUNDAY, day), { weekday: "short" })}
                      checked={when.weekdays.includes(day)}
                      onCheckedChange={(on) =>
                        patch({
                          when: {
                            ...when,
                            weekdays: on
                              ? [...when.weekdays, day]
                              : when.weekdays.filter((d) => d !== day),
                          },
                        })
                      }
                    />
                  ))}
                </fieldset>
              )}
            </>
          )}
          {props.invalid === "when" && (
            <Text variant="caption" color="secondary" role="alert">
              {when.kind === "dates"
                ? t(
                    when.dates.length === 0
                      ? "availability.close.when.datesRequired"
                      : "availability.close.when.datesTooMany",
                    { max: MAX_CLOSURE_BATCH }
                  )
                : t("availability.close.when.invalid")}
            </Text>
          )}
        </>
      )}
      {props.locked ? (
        // The server refuses a Host a close from a set time (it is not the emergency close), so
        // the choice is not offered: the preview and the save would both be a dead end.
        <dl className={styles.locked}>
          <dt>{t("availability.close.window.label")}</dt>
          <dd>{t("availability.close.window.allDay")}</dd>
          <dd>
            <Text variant="caption" color="secondary">
              {t("availability.close.window.hostNote")}
            </Text>
          </dd>
        </dl>
      ) : firstDate === "" ? null : (
        <Select
          label={t("availability.close.window.label")}
          value={form.fromMinute === null ? ALL_DAY : String(form.fromMinute)}
          options={[
            { value: ALL_DAY, label: t("availability.close.window.allDay") },
            ...props.startOptions.map((m) => ({
              value: String(m),
              // A booking pause stops booking from a time; anything else closes early.
              label: t(
                what.kind === "booking"
                  ? "availability.close.window.from"
                  : "availability.close.window.closeEarly",
                { time: minuteText(m, t, format) }
              ),
            })),
          ]}
          onChange={(v) => patch({ fromMinute: v === ALL_DAY ? null : Number(v) })}
        />
      )}

      {!props.locked && (
        <Stack gap="xs" role="group" aria-label={t("availability.close.what.label")}>
          <div className={styles.whatLine}>
            <Text variant="body">{whatSummary}</Text>
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={whatShown}
              onClick={() => setWhatOpen(!whatShown)}
            >
              {t("availability.close.what.change")}
            </Button>
          </div>
          {whatShown && (
            <>
              <RadioGroup
                label={t("availability.close.what.label")}
                name="close-what"
                value={what.kind}
                onChange={(kind) => patch({ what: whatKindDefaults(kind, services, sections) })}
              >
                <Radio value="venue" label={t("availability.close.what.venue")} />
                {(services.length > 0 || what.kind === "service") && (
                  <Radio value="service" label={t("availability.close.what.service")} />
                )}
                {(sections.length > 0 || what.kind === "section") && (
                  <Radio value="section" label={t("availability.close.what.section")} />
                )}
                <Radio value="booking" label={t("availability.close.what.booking")} />
              </RadioGroup>
              {what.kind === "service" && (
                <Select
                  label={t("availability.close.what.pickService")}
                  value={what.serviceId}
                  options={services.map((s) => ({ value: s.id, label: s.name }))}
                  onChange={(serviceId) => patch({ what: { kind: "service", serviceId } })}
                />
              )}
              {what.kind === "section" && (
                <Select
                  label={t("availability.close.what.pickSection")}
                  value={what.sectionId}
                  options={sections.map((s) => ({ value: s.id, label: s.name }))}
                  onChange={(sectionId) => patch({ what: { kind: "section", sectionId } })}
                />
              )}
              {what.kind === "booking" && (
                <Stack gap="xs" id={closeFieldId("what")}>
                  {CHANNELS.map((channel) => (
                    <Checkbox
                      key={channel}
                      label={t(`availability.close.what.channel.${channel}`)}
                      checked={what.types.includes(channel)}
                      onCheckedChange={(on) =>
                        patch({
                          what: {
                            kind: "booking",
                            types: on
                              ? [...what.types, channel]
                              : what.types.filter((c) => c !== channel),
                          },
                        })
                      }
                    />
                  ))}
                  {props.invalid === "what" && (
                    <Text variant="caption" color="secondary" role="alert">
                      {t("availability.close.what.channelRequired")}
                    </Text>
                  )}
                </Stack>
              )}
            </>
          )}
        </Stack>
      )}
      <Collapsible
        open={noteOpen}
        onOpenChange={setNoteOpen}
        trigger={t("availability.close.note.add")}
      >
        <Stack gap="md">
          <Input
            label={t("availability.close.staffNote")}
            value={form.staffNote}
            maxLength={500}
            showOptional
            onChange={(e) => patch({ staffNote: e.target.value })}
          />
          <TextArea
            id={closeFieldId("guestMessage")}
            label={t("availability.close.guestMessage")}
            value={form.guestMessage}
            maxLength={GUEST_MESSAGE_MAX_LENGTH}
            error={messageError}
            hint={
              messageError
                ? t("availability.close.guestMessageTooLong", { max: GUEST_MESSAGE_MAX_LENGTH })
                : undefined
            }
            showOptional
            onChange={(e) => patch({ guestMessage: e.target.value })}
          />
          <div className={styles.chips}>
            {SUGGESTIONS.map((key) => {
              const text =
                key === "holiday" && holiday
                  ? t("availability.close.suggestions.holidayNamed", { name: holiday })
                  : t(`availability.close.suggestions.${key}`);
              return (
                <Tag
                  key={key}
                  selected={form.guestMessage === text}
                  onClick={() => patch({ guestMessage: text })}
                >
                  {text}
                </Tag>
              );
            })}
          </div>
        </Stack>
      </Collapsible>

      {props.replacedDate && (
        <Alert variant="warning" title={t("alertTitle.closureReplaces")}>
          {t("availability.close.replaces", { date: fullDate(props.replacedDate) })}
        </Alert>
      )}
      <section
        className={styles.impact}
        aria-live="polite"
        aria-label={t("availability.close.impactLabel")}
      >
        {props.startReset && (
          <Text variant="caption" color="secondary">
            {t("availability.close.window.reset")}
          </Text>
        )}
        {impactLoading && (
          <SkeletonGroup>
            <Skeleton variant="text" width="60%" />
          </SkeletonGroup>
        )}
        {impactFailed && (
          <Stack gap="xs">
            <Text variant="body" color="secondary">
              {t("availability.close.impactFailed")}
            </Text>
            {props.onRetryImpact && (
              <div>
                {/* Not `disabled` while asking: a disabled button drops the focus the click gave it. */}
                <Button variant="secondary" size="sm" onClick={props.onRetryImpact}>
                  {t("availability.close.checkAgain")}
                </Button>
              </div>
            )}
          </Stack>
        )}
        {impact && !impactLoading && (
          <Text variant="body" color="primary">
            {impact.reservations === 0
              ? t("availability.close.impactNone")
              : t("availability.close.impact", {
                  count: impact.reservations,
                  guests: impact.covers,
                })}
          </Text>
        )}
        {guestDate && what.kind !== "booking" && (
          <Text variant="caption" color="secondary">
            {form.guestMessage.trim()
              ? t("availability.close.guestsWillSeeMessage", {
                  date: fullDate(guestDate),
                  status,
                  message: form.guestMessage.trim(),
                })
              : t("availability.close.guestsWillSee", { date: fullDate(guestDate), status })}
          </Text>
        )}
      </section>
    </Stack>
  );
}
