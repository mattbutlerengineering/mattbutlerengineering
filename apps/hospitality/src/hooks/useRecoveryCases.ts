import type { GuestNote, RecoveryCase, UpdateRecoveryCaseBody } from "@mbe/types";
import { createMutationHook } from "./create-mutation-hook.js";
import { createQueryHook } from "./create-query-hook.js";

export interface UseRecoveryCasesParams {
  venueId: string;
}

/** Every case for the venue; the inbox and the night summary narrow it client-side. */
export const useRecoveryCases = createQueryHook<RecoveryCase[], UseRecoveryCasesParams>({
  key: "recovery-cases",
  fetcher: async (params, api) => {
    if (!params) return [];
    return api.recoveryCases.list(params.venueId);
  },
  getEnabled: (params) => Boolean(params?.venueId),
});

/** What guests who rated their visit 4 or 5 wrote in the last 30 days, newest first. */
export const useGuestNotes = createQueryHook<GuestNote[], UseRecoveryCasesParams>({
  key: "guest-notes",
  fetcher: async (params, api) => {
    if (!params) return [];
    return api.recoveryCases.listGuestNotes(params.venueId);
  },
  getEnabled: (params) => Boolean(params?.venueId),
});

export interface UpdateRecoveryCaseVariables {
  venueId: string;
  id: string;
  body: UpdateRecoveryCaseBody;
}

export const useUpdateRecoveryCase = createMutationHook<UpdateRecoveryCaseVariables, RecoveryCase>({
  invalidateKeys: "recovery-cases",
  mutationFn: (api, { venueId, id, body }) => api.recoveryCases.update(venueId, id, body),
});
