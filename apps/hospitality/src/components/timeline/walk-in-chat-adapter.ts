import type { TFunction } from "i18next";
import type { Guest, Occasion, SeatingPreference, Table } from "@mbe/types";
import type { useApiClient } from "../../hooks/useApiClient.js";
import { tablesThatFit } from "../../utils/seating.js";
import type { FormChatAdapter, FormPatch } from "../form-chat/form-chat-adapter.js";
import { OCCASIONS, SEATINGS } from "../form-chat/form-chat-options.js";
import type { FormPatchOutcome } from "../form-chat/form-chat-stream.js";

/**
 * The walk-in dialog's side of the form chat. Policy only: the dialog hands in its current values
 * and its own setters, and nothing here saves anything.
 *
 * A party size is limited to the 8 the size buttons offer. It may be one no table fits: the dialog
 * then shows its nothing-free caption and the table stays empty. A table must be one that seats the
 * party now, judged against the party the patch lands on.
 */

const PARTY_SIZES = { min: 1, max: 8 };

type Api = Pick<ReturnType<typeof useApiClient>, "guests">;

export interface WalkInBindings {
  tables: readonly Table[];
  /** The dialog's values right now, as flat strings (`guestId` is the picked guest's id). */
  draft: Record<string, string>;
  api: Api;
  /** Guests `validate` resolved, so `commit` can hand the same one to the dialog's pick. */
  guestCache: Map<string, Guest>;
  t: TFunction;
  setGuestName: (name: string) => void;
  handlePartySizeChange: (size: number) => void;
  setTableId: (id: string) => void;
  setOccasion: (occasion: Occasion) => void;
  setSeatingPreference: (preference: SeatingPreference) => void;
  handlePick: (guest: Guest) => void;
}

type Errors = Record<string, string>;

function partySizeError(data: Record<string, string>, b: WalkInBindings): Errors {
  if (data.partySize === undefined) return {};
  const size = Number(data.partySize);
  const ok = Number.isInteger(size) && size >= PARTY_SIZES.min && size <= PARTY_SIZES.max;
  return ok ? {} : { partySize: b.t("formChat.walkIn.partySize", { max: PARTY_SIZES.max }) };
}

function tableErrors(
  data: Record<string, string>,
  merged: Record<string, string>,
  b: WalkInBindings
): Errors {
  if (data.tableId === undefined) return {};
  const size = Number(merged.partySize);
  const fitting = tablesThatFit(b.tables, size);
  if (fitting.length === 0) {
    return { tableId: b.t("formChat.walkIn.noTableFits", { size: merged.partySize }) };
  }
  return fitting.some((table) => table.id === data.tableId)
    ? {}
    : { tableId: b.t("formChat.walkIn.tableUnavailable", { size: merged.partySize }) };
}

async function guestErrors(data: Record<string, string>, b: WalkInBindings): Promise<Errors> {
  if (!data.guestId) return {};
  try {
    b.guestCache.set(data.guestId, await b.api.guests.get(data.guestId));
    return {};
  } catch {
    return { guestId: b.t("formChat.walkIn.guestLookupFailed") };
  }
}

export function createWalkInChatAdapter(b: WalkInBindings): FormChatAdapter {
  return {
    form: "walkIn",
    draftOf: () => b.draft,
    // Picking a guest fills their name; the summary counts the pair as one.
    fieldGroup: (field) => (field.startsWith("guest") ? "guest" : field),
    async validate(patch: FormPatch, { draft }): Promise<FormPatchOutcome> {
      const { data } = patch;
      const merged = { ...draft, ...data };
      const sizeErrors = partySizeError(data, b);
      // A table is judged against the party it lands on: skip it when that party is not valid.
      const table = sizeErrors.partySize ? {} : tableErrors(data, merged, b);
      const notAnOption = b.t("formChat.walkIn.notAnOption");
      const errors: Errors = {
        ...table,
        ...sizeErrors,
        ...(await guestErrors(data, b)),
        ...(data.occasion !== undefined && !OCCASIONS.includes(data.occasion)
          ? { occasion: notAnOption }
          : {}),
        ...(data.seatingPreference !== undefined && !SEATINGS.includes(data.seatingPreference)
          ? { seatingPreference: notAnOption }
          : {}),
      };
      return Object.keys(errors).length > 0
        ? { kind: "rejected", errors }
        : { kind: "applied", data };
    },
    commit(data) {
      // Party size first: the dialog re-picks the table for it, so an explicit table written after
      // it wins over the automatic one.
      if (data.partySize !== undefined) b.handlePartySizeChange(Number(data.partySize));
      if (data.tableId !== undefined) b.setTableId(data.tableId);
      if (data.occasion !== undefined) b.setOccasion(data.occasion as Occasion);
      if (data.seatingPreference !== undefined)
        b.setSeatingPreference(data.seatingPreference as SeatingPreference);
      const guest = data.guestId ? b.guestCache.get(data.guestId) : undefined;
      if (guest) b.handlePick(guest);
      if (data.guestName !== undefined) b.setGuestName(data.guestName);
    },
  };
}
