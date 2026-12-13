import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { axe } from "vitest-axe";
import type { Reservation, ReservationStatus } from "@mbe/types";
import { ReservationBlock } from "./ReservationBlock.js";

// WCAG 2.5.3 (#9298, #10068, #11967): the accessible name must contain every word the block
// shows, for every status and every optional extra, run through axe's own rule.
const LABEL_RULE = {
  runOnly: { type: "rule" as const, values: ["label-content-name-mismatch"] },
};

const STATUSES: readonly ReservationStatus[] = [
  "PENDING",
  "CONFIRMED",
  "CANCELLED",
  "COMPLETED",
  "NO_SHOW",
];

function makeReservation(overrides: Partial<Reservation> = {}): Reservation {
  return {
    id: "res-1",
    date: "2026-05-14",
    startTime: "2026-05-14T18:30:00.000Z",
    endTime: "2026-05-14T20:00:00.000Z",
    partySize: 3,
    status: "CONFIRMED",
    notes: null,
    cancellationReason: null,
    cancellationNote: null,
    guestName: "Dave Wilson",
    guestEmail: null,
    guestPhone: null,
    guestId: null,
    userId: null,
    occasion: null,
    seatingPreference: null,
    tableId: "table-1",
    venueId: null,
    createdAt: "2026-05-14T10:00:00.000Z",
    updatedAt: "2026-05-14T10:00:00.000Z",
    ...overrides,
  };
}

const EXTRAS: ReadonlyArray<readonly [string, Partial<Reservation>]> = [
  ["plain", {}],
  ["visit ordinal", { guest: { visitCount: 3, communicationPreference: null } }],
  ["RSVP chip", { inviteRsvp: { in: 2, partySize: 3 } }],
  ["override tag", { overrideReason: "Regulars, kitchen agreed" }],
  [
    "all extras",
    {
      guest: { visitCount: 3, communicationPreference: null },
      inviteRsvp: { in: 2, partySize: 3 },
      overrideReason: "Regulars, kitchen agreed",
    },
  ],
];

const style = { left: 100, width: 200 };

describe("ReservationBlock label in name (axe label-content-name-mismatch)", () => {
  for (const status of STATUSES) {
    for (const [extra, overrides] of EXTRAS) {
      it(`${status} / ${extra}: the name contains every visible word`, async () => {
        const { container } = render(
          <main>
            <ReservationBlock
              reservation={makeReservation({ ...overrides, status })}
              style={style}
            />
          </main>
        );
        const result = await axe(container, LABEL_RULE);
        expect(result.violations).toEqual([]);
        expect(result.incomplete).toEqual([]);
      });
    }
  }
});

describe("ReservationBlock status word separator survives clipping (#11967)", () => {
  afterEach(() => vi.restoreAllMocks());

  // axe drops the text of any element it judges clipped by an overflow:hidden ancestor
  // (`overflowHidden`: a zero-width box beyond an absolutely positioned ancestor's edge does not
  // overlap it). The
  // separator between the status word and the party count used to be its own absolutely
  // positioned span holding one space; in a narrow block its box sat past the end of the
  // narrow block, axe dropped the space, read "Cancelled3" as one word and
  // reported the name as not containing it. A separator must be plain text of the details line.
  it.each(["PENDING", "CANCELLED", "NO_SHOW"] as const)(
    "%s: the separator is not an element axe can clip away",
    async (status) => {
      const sheet = document.createElement("style");
      sheet.textContent = `
        .block { position: absolute; overflow: hidden; }
        .details { overflow: hidden; white-space: nowrap; }
      `;
      document.head.append(sheet);
      // The block is 40px wide; any whitespace-only element sits at x=60, past its edge, the way a
      // wide status word pushes the separator out of a narrow block.
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
        this: Element
      ) {
        const whitespaceOnly = this.children.length === 0 && (this.textContent ?? "").trim() === "";
        const isBox = this.classList.contains("block") || this.classList.contains("details");
        const x = isBox ? 0 : whitespaceOnly ? 60 : 10;
        const width = isBox ? 40 : whitespaceOnly ? 0 : 20;
        return new DOMRect(x, 0, width, 12);
      });
      try {
        const { container } = render(
          <main>
            <ReservationBlock reservation={makeReservation({ status })} style={style} />
          </main>
        );
        expect(screen.getByRole("button")).toBeInTheDocument();
        const result = await axe(container, LABEL_RULE);
        expect(result.violations).toEqual([]);
      } finally {
        sheet.remove();
      }
    }
  );
});
