import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, ConfirmDialog, Input, Stack, Tag } from "@mattbutlerengineering/rialto";
import {
  SERVICE_NAME_MAX_LENGTH,
  SERVICE_PRESET_IDS,
  WEEK_DISPLAY_ORDER,
  addBlock,
  setBlockDays,
  effectiveDays,
  removeBlock,
  replaceBlock,
  toggleBlockDay,
  type BlockDayToggle,
  type KeptHours,
  type QuickSetupDraft,
  type ServiceDraft,
} from "./quick-setup-draft.js";
import { overlapsAgainst, type QuickSetupIssue } from "./quick-setup-validate.js";
import { placePreset, setDaysAndReplace } from "./quick-setup-placement.js";
import {
  issuesFor,
  useQuickSetupFieldId,
  useQuickSetupRowScope,
  useWeekdayName,
} from "./quick-setup-field-helpers.js";
import { DayPicker, IssueText, timeProblems } from "./quick-setup-fields.js";
import { setServiceKept, shownKept } from "./quick-setup-options.js";
import { HoursBlockFieldset } from "./QuickSetupBlock.js";
import { ServicePacingFields } from "./ServicePacingFields.js";
import { ServiceFields, type ServiceFieldsValue } from "./service-fields/ServiceFields.js";
import styles from "./QuickSetupForm.module.css";

export interface ServiceRowProps {
  readonly draft: QuickSetupDraft;
  readonly service: ServiceDraft;
  readonly index: number;
  readonly removable: boolean;
  readonly issues: readonly QuickSetupIssue[];
  readonly onChange: (next: ServiceDraft) => void;
  readonly onRemove: () => void;
  /** Says something politely to a screen reader (the form's status region). */
  readonly announce: (message: string) => void;
  /** Offer "More options" (Seat every, Booked by). Off where the form's save drops them. */
  readonly optionFields: boolean;
  /** What the save falls back to for a service of this name that carries no values of its own. */
  readonly storedKept: KeptHours | undefined;
}

/**
 * One service: name chips, name, the shared service fields (times, and "More options" for
 * seating and booking), and the two disclosures for its own days and hours.
 */
export function ServiceRow({
  draft,
  service,
  index,
  removable,
  issues,
  onChange,
  onRemove,
  announce,
  optionFields,
  storedKept,
}: ServiceRowProps) {
  const fieldId = useQuickSetupFieldId();
  const rowScope = useQuickSetupRowScope();
  const { t } = useTranslation();
  const dayName = useWeekdayName();
  const [removeConfirmOpen, setRemoveConfirmOpen] = useState(false);
  const nameProblems = issuesFor(issues, service.id, "name");
  const presetName = (id: (typeof SERVICE_PRESET_IDS)[number]) =>
    t(`availability.quickSetup.presets.${id}`);
  // What the save will write for this service, so a change to one value starts from the other.
  const shown = shownKept(service, storedKept);
  // The fields hand back what they did not change as the same object, so a change of times
  // alone never writes seating or booking types onto the service.
  const applyFields = (next: ServiceFieldsValue) => {
    const { seating, bookingTypes, ...times } = next;
    const timed = { ...service, ...times };
    const untouched = seating === shown.seating && bookingTypes === shown.bookingTypes;
    onChange(untouched ? timed : setServiceKept(timed, { seating, bookingTypes }, storedKept));
  };
  const serviceName =
    service.name.trim() || t("availability.quickSetup.serviceN", { n: index + 1 });

  // F1 3: the days disclosure is open while the service has days of its own.
  const ownDays = service.days !== null;
  const daysRef = useRef<HTMLFieldSetElement>(null);
  const daysButtonRef = useRef<HTMLButtonElement>(null);
  const focusAfterToggleRef = useRef<"into" | "back" | null>(null);
  useEffect(() => {
    const target = focusAfterToggleRef.current;
    focusAfterToggleRef.current = null;
    if (target === "into") daysRef.current?.querySelector("input")?.focus();
    if (target === "back") daysButtonRef.current?.focus();
  }, [ownDays]);
  const setOwnDays = (open: boolean) => {
    focusAfterToggleRef.current = open ? "into" : "back";
    onChange(setDaysAndReplace(draft, service, open ? [...draft.days] : null));
  };

  // F1 4: a new block takes focus on its first day.
  const hoursButtonRef = useRef<HTMLButtonElement>(null);
  const newBlockRef = useRef<string | null>(null);
  useEffect(() => {
    const id = newBlockRef.current;
    newBlockRef.current = null;
    if (id === null) return;
    document
      .getElementById(fieldId(service.id, "days", id))
      ?.querySelector("input")
      ?.focus();
  }, [service.blocks.length, service.id, fieldId]);
  const daysText = (days: readonly number[]) =>
    WEEK_DISPLAY_ORDER.filter((day) => days.includes(day))
      .map((day) => dayName(day, "short"))
      .join(", ");
  const addHours = () => {
    const id = crypto.randomUUID();
    newBlockRef.current = id;
    announce(t("availability.quickSetup.blockAdded"));
    onChange(addBlock(service, id));
  };
  const applyBlockDays = (result: BlockDayToggle, movedDays: readonly number[]) => {
    const lines = [
      ...(result.moved && movedDays.length > 0
        ? [
            t("availability.quickSetup.blockDayMoved", {
              day: movedDays.map((day) => dayName(day)).join(", "),
            }),
          ]
        : []),
      ...result.removed.map((b) =>
        t("availability.quickSetup.blockRemoved", { days: daysText(b.days) })
      ),
    ];
    if (lines.length > 0) announce(lines.join(" "));
    onChange(result.service);
  };
  const toggleBlockDays = (blockId: string, day: number) =>
    applyBlockDays(toggleBlockDay(service, blockId, day), [day]);
  const setBlockShortcut = (blockId: string, days: readonly number[]) => {
    const offered = effectiveDays(draft, service);
    const taken = service.blocks
      .filter((b) => b.id !== blockId)
      .flatMap((b) => b.days)
      .filter((day) => days.includes(day) && offered.includes(day));
    applyBlockDays(setBlockDays(service, blockId, days, offered), taken);
  };
  const removeHours = (blockId: string) => {
    const block = service.blocks.find((b) => b.id === blockId);
    announce(
      block && block.days.length > 0
        ? t("availability.quickSetup.blockRemoved", { days: daysText(block.days) })
        : t("availability.quickSetup.blockRemovedEmpty")
    );
    onChange(removeBlock(service, blockId));
    hoursButtonRef.current?.focus();
  };
  const offeredDays = effectiveDays(draft, service);
  // The chip that was pressed leaves with the chips: focus goes to the name it filled in.
  const pickPreset = (id: (typeof SERVICE_PRESET_IDS)[number]) => {
    onChange(placePreset(draft, service.id, id, presetName(id)));
    document.getElementById(fieldId(service.id, "name"))?.focus();
  };

  return (
    <fieldset className={styles.service}>
      <legend className={styles.legend}>
        {t("availability.quickSetup.serviceN", { n: index + 1 })}
      </legend>
      <Stack gap="sm">
        {/* Suggestions are for a service with no name yet; a named one has no use for them. */}
        {service.name.trim() === "" && (
          <div
            className={styles.chips}
            role="group"
            aria-label={t("availability.quickSetup.presetsLabel")}
          >
            {SERVICE_PRESET_IDS.map((id) => (
              <Tag key={id} onClick={() => pickPreset(id)}>
                {presetName(id)}
              </Tag>
            ))}
          </div>
        )}
        <Input
          id={fieldId(service.id, "name")}
          label={t("availability.quickSetup.nameLabel")}
          value={service.name}
          maxLength={SERVICE_NAME_MAX_LENGTH}
          error={nameProblems.length > 0}
          onChange={(e) => onChange({ ...service, name: e.target.value })}
        />
        <IssueText problems={nameProblems} draft={draft} />
        <ServiceFields
          value={{
            opens: service.opens,
            lastSeating: service.lastSeating,
            closes: service.closes,
            lastSeatingLinked: service.lastSeatingLinked,
            ...shown,
          }}
          onChange={applyFields}
          idScope={rowScope(service.id)}
          problems={timeProblems(
            draft,
            [...issues, ...overlapsAgainst(issues, service.id)],
            service.id
          )}
          options={optionFields ? "collapsed" : "hidden"}
          extraOptions={
            <ServicePacingFields
              pacing={service.pacing}
              onChange={(pacing) => {
                const { pacing: _was, ...rest } = service;
                onChange(pacing ? { ...rest, pacing } : rest);
              }}
              buffer={service.bufferMinutes}
              onBufferChange={(bufferMinutes) => {
                const { bufferMinutes: _was, ...rest } = service;
                onChange(bufferMinutes ? { ...rest, bufferMinutes } : rest);
              }}
              idScope={rowScope(service.id)}
            />
          }
        >
          {/* One control at a time: the opener while the service follows the shared Days, and
              "Use the shared days" once it has its own (ux.md F1 3). */}
          {ownDays ? (
            <>
              <div>
                <Button variant="secondary" size="sm" onClick={() => setOwnDays(false)}>
                  {t("availability.quickSetup.useSharedDays")}
                </Button>
              </div>
              <DayPicker
                id={fieldId(service.id, "days")}
                ref={daysRef}
                legend={t("availability.quickSetup.runsOn", { service: serviceName })}
                days={service.days}
                onChange={(days) => onChange(setDaysAndReplace(draft, service, days))}
                draft={draft}
                problems={issuesFor(issues, service.id, "days")}
              />
            </>
          ) : (
            <div>
              <Button
                ref={daysButtonRef}
                variant="secondary"
                size="sm"
                onClick={() => setOwnDays(true)}
              >
                {t("availability.quickSetup.differentDays")}
              </Button>
            </div>
          )}
          <div>
            <Button ref={hoursButtonRef} variant="secondary" size="sm" onClick={addHours}>
              {t("availability.quickSetup.differentHours")}
            </Button>
          </div>
          {service.blocks.map((block) => (
            <HoursBlockFieldset
              key={block.id}
              draft={draft}
              service={service}
              block={block}
              offeredDays={offeredDays}
              serviceName={serviceName}
              serviceKept={shown}
              blockKept={shownKept(block, storedKept)}
              issues={issues}
              onChange={(next) => onChange(replaceBlock(service, next))}
              onToggleDay={(day) => toggleBlockDays(block.id, day)}
              onSetDays={(days) => setBlockShortcut(block.id, days)}
              onRemove={() => removeHours(block.id)}
            />
          ))}
        </ServiceFields>
        {removable && (
          <div>
            <Button variant="secondary" size="sm" onClick={() => setRemoveConfirmOpen(true)}>
              {t("availability.quickSetup.removeService", { n: index + 1 })}
            </Button>
          </div>
        )}
      </Stack>
      <ConfirmDialog
        open={removeConfirmOpen}
        title={t("availability.quickSetup.removeServiceTitle", { n: index + 1 })}
        confirmLabel={t("availability.quickSetup.removeService", { n: index + 1 })}
        cancelLabel={t("availability.quickSetup.removeServiceCancel")}
        variant="destructive"
        onConfirm={() => {
          setRemoveConfirmOpen(false);
          onRemove();
        }}
        onCancel={() => setRemoveConfirmOpen(false)}
      />
    </fieldset>
  );
}
