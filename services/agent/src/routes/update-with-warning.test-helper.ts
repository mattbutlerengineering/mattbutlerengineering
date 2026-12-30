import { vi } from "vitest";

/** `reservations.updateWithWarning` over the same fake's `update`: one PATCH, with no warning. */
export function fakeUpdateWithWarning() {
  return vi.fn(async function (
    this: { update: (id: string, patch: never) => Promise<unknown> },
    id: string,
    patch: unknown
  ): Promise<{ reservation: unknown; warningCode?: string }> {
    return { reservation: await this.update(id, patch as never) };
  });
}
