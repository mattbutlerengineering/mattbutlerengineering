import {
  useReducer,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Button,
  Checkbox,
  Divider,
  Drawer,
  Input,
  Stack,
  Tag,
  Text,
  TextArea,
  useToast,
} from "@mattbutlerengineering/rialto";
import type { Guest, Reservation, UpdateGuestRequest } from "@mbe/types";
import { useFormState } from "../../hooks/use-form-state.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { FilledField } from "../form-chat/FilledField.js";
import drawerLayout from "../form-chat/FormChatDrawerLayout.module.css";
import chatStyles from "../form-chat/FormChatPanel.module.css";
import { FormChatPanel } from "../form-chat/FormChatPanel.js";
import { FormChatToggle } from "../form-chat/FormChatToggle.js";
import { RESERVATION_STATUS_KEYS } from "../timeline/status-keys.js";
import { useFormChat } from "../form-chat/useFormChat.js";
import { useFormOffer } from "../form-chat/useFormOffer.js";
import { GuestCard } from "./GuestCard.js";
import { createGuestDrawerChatAdapter } from "./guest-drawer-chat-adapter.js";
import { createGuestFormSchema, DIETARY_RESTRICTION_OPTIONS } from "./guest-form-schema.js";
import { dietaryRestrictionText } from "./guest-signals.js";
import { recentVisits } from "./recent-visits.js";

/* ── Reducer ────────────────────────────────── */

type DrawerExtras = {
  tags: string[];
  dietaryRestrictions: string[];
  tagInput: string;
};

type DrawerState = {
  /** The guest the form was filled from: edits are told against this, not the live row. */
  seed: Guest | null;
  isEditing: boolean;
  extras: DrawerExtras;
};

type DrawerAction =
  | { type: "reset"; guest: Guest }
  /** The guest as just saved: the next save is told against this. */
  | { type: "saved"; guest: Guest }
  | { type: "set_editing"; isEditing: boolean }
  | { type: "set_extras"; extras: DrawerExtras }
  | { type: "toggle_dietary"; restriction: string }
  | { type: "add_tag" }
  | { type: "remove_tag"; tag: string }
  | { type: "update_tag_input"; value: string };

const INITIAL_EXTRAS: DrawerExtras = { tags: [], dietaryRestrictions: [], tagInput: "" };
const INITIAL_DRAWER_STATE: DrawerState = {
  seed: null,
  isEditing: false,
  extras: INITIAL_EXTRAS,
};

/** The tags plus the one still being typed, if it is new. */
function tagsWithTyped({ tags, tagInput }: DrawerExtras): string[] {
  const typed = tagInput.trim();
  return !typed || tags.includes(typed) ? tags : [...tags, typed];
}

function drawerReducer(state: DrawerState, action: DrawerAction): DrawerState {
  switch (action.type) {
    case "reset":
      return {
        seed: action.guest,
        isEditing: false,
        extras: {
          tags: action.guest.tags ? [...action.guest.tags] : [],
          dietaryRestrictions: action.guest.dietaryRestrictions
            ? [...action.guest.dietaryRestrictions]
            : [],
          tagInput: "",
        },
      };
    case "saved":
      return { ...state, seed: action.guest };
    case "set_editing":
      return { ...state, isEditing: action.isEditing };
    case "set_extras":
      return { ...state, extras: action.extras };
    case "toggle_dietary": {
      const current = state.extras.dietaryRestrictions;
      const next = current.includes(action.restriction)
        ? current.filter((r) => r !== action.restriction)
        : [...current, action.restriction];
      return { ...state, extras: { ...state.extras, dietaryRestrictions: next } };
    }
    case "add_tag":
      return {
        ...state,
        extras: { ...state.extras, tags: tagsWithTyped(state.extras), tagInput: "" },
      };
    case "remove_tag":
      return {
        ...state,
        extras: { ...state.extras, tags: state.extras.tags.filter((t) => t !== action.tag) },
      };
    case "update_tag_input":
      return { ...state, extras: { ...state.extras, tagInput: action.value } };
  }
}

/**
 * Maps an edited text field to its PATCH value: `undefined` when untouched
 * (server skips it), `null` when the user emptied it (server clears it).
 */
function patchValue(input: string, original: string | null | undefined): string | null | undefined {
  const next = input.trim();
  if (next === (original ?? "")) return undefined;
  return next || null;
}

/** The edited list, or `undefined` when it holds what it was filled with. */
function patchList(next: string[], original: string[] | null | undefined): string[] | undefined {
  const before = original ?? [];
  const same = next.length === before.length && next.every((item) => before.includes(item));
  return same ? undefined : next;
}

/* ── Props ──────────────────────────────────── */

export interface GuestDrawerProps {
  guest: Guest | null;
  open: boolean;
  onClose: () => void;
  onSave: (guestId: string, data: UpdateGuestRequest) => Promise<void>;
  guestReservations: Reservation[];
  isLoadingHistory: boolean;
}

/* ── Component ──────────────────────────────── */

export function GuestDrawer({
  guest,
  open,
  onClose,
  onSave,
  guestReservations,
  isLoadingHistory,
}: GuestDrawerProps) {
  const { t } = useTranslation();
  const guestFormSchema = useMemo(() => createGuestFormSchema(t), [t]);
  const [state, dispatch] = useReducer(drawerReducer, INITIAL_DRAWER_STATE);
  const { seed, isEditing, extras } = state;
  const { toast } = useToast();
  const { formatCalendarDate } = useVenueFormat();

  /** What the form holds now, replaced on every edit. */
  const latestEditRef = useRef<object | null>(null);

  const {
    fields,
    setField,
    isPending,
    error,
    reset: resetForm,
    handleSubmit,
  } = useFormState(
    {
      name: guest?.name ?? "",
      email: guest?.email ?? "",
      phone: guest?.phone ?? "",
      notes: guest?.notes ?? "",
    },
    async (data) => {
      if (!guest) return;
      const original = seed ?? guest;
      const submittedEdit = latestEditRef.current;
      await onSave(guest.id, {
        // Only what was edited here is sent, so a colleague's change made meanwhile stays.
        name: patchValue(data.name, original.name) ?? undefined,
        email: patchValue(data.email, original.email),
        phone: patchValue(data.phone, original.phone),
        notes: patchValue(data.notes, original.notes),
        tags: patchList(tagsWithTyped(extras), original.tags),
        dietaryRestrictions: patchList(extras.dietaryRestrictions, original.dietaryRestrictions),
      });
      dispatch({
        type: "saved",
        guest: {
          ...original,
          name: data.name.trim(),
          email: data.email.trim() || null,
          phone: data.phone.trim() || null,
          notes: data.notes.trim() || null,
          tags: tagsWithTyped(extras),
          dietaryRestrictions: extras.dietaryRestrictions,
        },
      });
      // Edited again while the save was going: that change is not saved yet, so keep editing.
      if (latestEditRef.current === submittedEdit) {
        dispatch({ type: "add_tag" });
        dispatch({ type: "set_editing", isEditing: false });
      }
      toast({ title: t("crm.drawer.updated"), variant: "success" });
    },
    guestFormSchema
  );

  useEffect(() => {
    latestEditRef.current = { fields, extras };
  }, [fields, extras]);

  useEffect(() => {
    if (guest && open) {
      dispatch({ type: "reset", guest });
      resetForm();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps, @eslint-react/exhaustive-deps
  }, [guest?.id, open]);

  const handleTagInputKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    // Enter that confirms an IME candidate must not add a half-composed tag.
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      dispatch({ type: "add_tag" });
    }
  }, []);

  const chatAdapter = createGuestDrawerChatAdapter({
    draft: {
      name: fields.name,
      email: fields.email,
      phone: fields.phone,
      notes: fields.notes,
      tags: extras.tags.join(", "),
      dietaryRestrictions: extras.dietaryRestrictions.join(", "),
    },
    t,
    setField,
    setExtras: (next) => dispatch({ type: "set_extras", extras: { ...extras, ...next } }),
  });
  const chat = useFormChat(chatAdapter, guest?.venueId);
  const offerNote = useFormOffer(chatAdapter, chat);
  const filled = chat.marks.isFilled;
  const showChat = chat.open || chat.asideReason !== undefined;
  // When chat `offer_form` lands a prefilled patch on open, switch into edit mode automatically.
  useEffect(() => {
    if (offerNote && !isEditing) dispatch({ type: "set_editing", isEditing: true });
  }, [offerNote, isEditing]);
  // A line the drawer adds to the chat when Cancel edit throws the chat's fills away.
  const [discardedNotice, setDiscardedNotice] = useState<string | undefined>(undefined);
  const enterEditMode = useCallback(() => {
    if (!guest) return;
    // Re-seed from the latest guest row when entering edit mode so a
    // concurrent update made while the drawer was open is never clobbered.
    dispatch({ type: "reset", guest });
    resetForm();
    dispatch({ type: "set_editing", isEditing: true });
  }, [guest, resetForm]);

  const chatOpen = chat.open;
  // Pressing the toggle in read-only mode enters edit mode first: the chat fills the edit form.
  const chatToggle = {
    ...chat,
    toggle: () => {
      if (!chatOpen && !isEditing) enterEditMode();
      setDiscardedNotice(undefined);
      chat.toggle();
    },
  };

  const handleCancelEdit = useCallback(() => {
    if (isPending) return;
    if (guest) {
      dispatch({ type: "reset", guest });
      resetForm();
    }
    // With the chat open the drawer stays in edit mode: the chat has no fields to fill in the
    // read-only view. The form is reset either way, which clears every chat mark.
    dispatch({ type: "set_editing", isEditing: chatOpen });
    if (chatOpen) setDiscardedNotice(t("formChat.guest.discarded"));
  }, [guest, resetForm, chatOpen, isPending, t]);

  // Same pre-existing bug RecoveryCaseDrawer.tsx had: this drawer also loses its exit
  // animation because GuestsPage nulls `guest` the instant it clears the selection.
  // Left unfixed here — out of scope for the fix this lint rule was added for.
  // eslint-disable-next-line mbe-local/no-early-return-before-open-prop
  if (!guest) return null;

  const opened = seed ?? guest;
  // What a save would send. Values the chat filled in count too.
  const hasUnsavedChanges = [
    patchValue(fields.name, opened.name),
    patchValue(fields.email, opened.email),
    patchValue(fields.phone, opened.phone),
    patchValue(fields.notes, opened.notes),
    patchList(tagsWithTyped(extras), opened.tags),
    patchList(extras.dietaryRestrictions, opened.dietaryRestrictions),
  ].some((value) => value !== undefined);

  // The assistant can save any restriction: one outside the standard list must be removable too.
  const dietaryOptions = [
    ...new Set<string>([
      ...DIETARY_RESTRICTION_OPTIONS,
      ...(seed?.dietaryRestrictions ?? []),
      ...extras.dietaryRestrictions,
    ]),
  ];

  const isEmailValid =
    !fields.email.trim() || guestFormSchema.shape.email.safeParse(fields.email).success;
  const isPhoneValid =
    !fields.phone.trim() || guestFormSchema.shape.phone.safeParse(fields.phone).success;
  const isFormValid = fields.name.trim().length > 0 && isEmailValid && isPhoneValid;

  const visits = recentVisits(guestReservations);

  return (
    <Drawer
      open={open}
      // The save answers into this form, so it stays open until then (ADR-057 rule 4).
      onClose={() => {
        if (!isPending) onClose();
      }}
      hasUnsavedChanges={isEditing && hasUnsavedChanges && !isPending}
      title={isEditing ? t("crm.drawer.editTitle", { name: guest.name }) : guest.name}
      side="right"
      size={chatOpen ? "wide" : "default"}
      footer={
        isEditing ? (
          <Stack direction="row" gap="sm" justify="end">
            <Button
              variant="ghost"
              onClick={handleCancelEdit}
              aria-disabled={isPending || undefined}
            >
              {t("crm.drawer.cancel")}
            </Button>
            <Button
              variant="primary"
              onClick={handleSubmit}
              disabled={!isFormValid}
              isLoading={isPending}
              loadingText={t("crm.drawer.saving")}
            >
              {t("crm.drawer.save")}
            </Button>
          </Stack>
        ) : (
          <Stack direction="row" gap="sm" justify="end">
            <Button variant="ghost" onClick={onClose}>
              {t("crm.drawer.close")}
            </Button>
            <Button variant="secondary" onClick={enterEditMode}>
              {t("crm.drawer.editGuest")}
            </Button>
          </Stack>
        )
      }
    >
      <div className={chatOpen ? drawerLayout.twoColumn : undefined}>
        {chat.available && (
          <Stack gap="sm" className={chatOpen ? chatStyles.column : undefined}>
            <Stack direction="row" justify="end">
              <FormChatToggle chat={chatToggle} />
            </Stack>
            {showChat && (
              <FormChatPanel
                chat={chat}
                adapter={chatAdapter}
                venueId={guest.venueId}
                tables={[]}
                notice={discardedNotice}
              />
            )}
            {offerNote && (
              <Text variant="caption" color="secondary" role="status">
                {offerNote}
              </Text>
            )}
          </Stack>
        )}
        {isEditing ? (
          <Stack gap="md">
            {error && (
              <Alert variant="error" title={t("alertTitle.guestSaveFailed")}>
                {error}
              </Alert>
            )}
            <FilledField filled={filled("name")} label={t("crm.drawer.name")}>
              <Input
                label={t("crm.drawer.name")}
                type="text"
                placeholder={t("crm.drawer.namePlaceholder")}
                value={fields.name}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setField("name", e.target.value)}
              />
            </FilledField>
            <FilledField filled={filled("email")} label={t("crm.drawer.email")}>
              <Input
                label={t("crm.drawer.email")}
                type="email"
                placeholder={t("crm.drawer.emailPlaceholder")}
                value={fields.email}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setField("email", e.target.value)}
                error={!isEmailValid}
                hint={!isEmailValid ? t("crm.drawer.invalidEmail") : undefined}
              />
            </FilledField>
            <FilledField filled={filled("phone")} label={t("crm.drawer.phone")}>
              <Input
                label={t("crm.drawer.phone")}
                type="tel"
                placeholder={t("crm.drawer.phonePlaceholder")}
                value={fields.phone}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setField("phone", e.target.value)}
                error={!isPhoneValid}
                hint={!isPhoneValid ? t("crm.drawer.invalidPhone") : undefined}
              />
            </FilledField>
            <FilledField filled={filled("notes")} label={t("crm.drawer.notes")}>
              <TextArea
                label={t("crm.drawer.notes")}
                placeholder={t("crm.drawer.notesPlaceholder")}
                value={fields.notes}
                onChange={(e: ChangeEvent<HTMLTextAreaElement>) =>
                  setField("notes", e.target.value)
                }
                rows={4}
                autoResize
              />
            </FilledField>

            <FilledField filled={filled("tags")} label={t("crm.drawer.tags")}>
              <Stack gap="xs">
                <Text variant="label" color="secondary">
                  {t("crm.drawer.tags")}
                </Text>
                <Stack direction="row" gap="xs" wrap>
                  {extras.tags.map((tag) => (
                    <Button
                      key={tag}
                      variant="ghost"
                      onClick={() => dispatch({ type: "remove_tag", tag })}
                      aria-label={t("crm.drawer.removeTag", { tag })}
                    >
                      {tag} ×
                    </Button>
                  ))}
                </Stack>
                <Input
                  aria-label={t("crm.drawer.addTag")}
                  type="text"
                  placeholder={t("crm.drawer.addTag")}
                  value={extras.tagInput}
                  onChange={(e: ChangeEvent<HTMLInputElement>) =>
                    dispatch({ type: "update_tag_input", value: e.target.value })
                  }
                  onKeyDown={handleTagInputKeyDown}
                />
              </Stack>
            </FilledField>

            <FilledField filled={filled("dietaryRestrictions")} label={t("crm.card.dietary")}>
              <Stack gap="xs">
                <Text variant="label" color="secondary">
                  {t("crm.card.dietary")}
                </Text>
                <Stack gap="xs">
                  {dietaryOptions.map((restriction) => (
                    <Checkbox
                      key={restriction}
                      label={dietaryRestrictionText(restriction, t)}
                      checked={extras.dietaryRestrictions.includes(restriction)}
                      onCheckedChange={() => dispatch({ type: "toggle_dietary", restriction })}
                    />
                  ))}
                </Stack>
              </Stack>
            </FilledField>
          </Stack>
        ) : (
          <Stack gap="lg">
            <GuestCard guestId={guest.id} onEditProfile={enterEditMode} />

            {guest.tags && guest.tags.length > 0 && (
              <>
                <Divider />
                <Stack gap="xs">
                  <Text variant="label" color="secondary">
                    {t("crm.drawer.tags")}
                  </Text>
                  <Stack direction="row" gap="xs" wrap>
                    {guest.tags.map((tag) => (
                      <Tag key={tag}>{tag}</Tag>
                    ))}
                  </Stack>
                </Stack>
              </>
            )}

            {isLoadingHistory && (
              <Text variant="caption" color="secondary">
                {t("crm.drawer.loadingHistory")}
              </Text>
            )}

            {!isLoadingHistory && visits.length > 0 && (
              <>
                <Divider />
                <Stack gap="xs">
                  <Text variant="label" color="secondary">
                    {t("crm.drawer.recent")}
                  </Text>
                  {visits.map((r) => (
                    <Text key={r.id} variant="caption" color="secondary">
                      {formatCalendarDate(r.date, {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}{" "}
                      &middot; {t("crm.drawer.partyGuests", { count: r.partySize })}
                      {/* A booking that never happened must not read as a visit. */}
                      {(r.status === "CANCELLED" || r.status === "NO_SHOW") &&
                        ` · ${t(RESERVATION_STATUS_KEYS[r.status])}`}
                    </Text>
                  ))}
                </Stack>
              </>
            )}
          </Stack>
        )}
      </div>
    </Drawer>
  );
}
