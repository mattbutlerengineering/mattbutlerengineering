import { describe, expect, it } from "vitest";
import { resolveChatRecordRef } from "./chatRecordRef.js";

describe("resolveChatRecordRef", () => {
  it("resolves reservationId from toolInput or fields", () => {
    expect(
      resolveChatRecordRef({
        toolName: "modify_reservation",
        toolInput: { reservationId: "res-42" },
      })
    ).toEqual({ kind: "reservation", id: "res-42" });

    expect(
      resolveChatRecordRef({
        toolName: "lookup_reservation",
        fields: [{ field: "reservationId", kind: "text", label: "ID", value: "res-9" }],
      })
    ).toEqual({ kind: "reservation", id: "res-9" });
  });

  it("resolves tableId from toolInput or fields", () => {
    expect(
      resolveChatRecordRef({
        toolName: "update_table_status",
        toolInput: { tableId: "tbl-5" },
      })
    ).toEqual({ kind: "table", id: "tbl-5" });
  });

  it("falls back to generic id only for known reservation/table tools", () => {
    expect(
      resolveChatRecordRef({
        toolName: "lookup_reservation",
        toolInput: { id: "r-1" },
      })
    ).toEqual({ kind: "reservation", id: "r-1" });

    expect(
      resolveChatRecordRef({
        toolName: "get_table_status",
        toolInput: { id: "t-2" },
      })
    ).toEqual({ kind: "table", id: "t-2" });

    expect(
      resolveChatRecordRef({
        toolName: "search_guests",
        toolInput: { id: "g-3" },
      })
    ).toBeUndefined();
  });
});
