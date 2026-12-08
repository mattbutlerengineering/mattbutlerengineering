import { describe, it, expect } from "vitest";
import { createDeadEndConfirmGuard, NOTHING_PROPOSED_NOTICE } from "./gen-dead-end-confirm.js";

describe("createDeadEndConfirmGuard", () => {
  it("is not dead-ended with no text and no write calls", () => {
    const guard = createDeadEndConfirmGuard();
    expect(guard.deadEnded()).toBe(false);
  });

  it("is dead-ended when the reply asks to confirm or cancel but no write was ever called", () => {
    const guard = createDeadEndConfirmGuard();
    guard.text("Would you like to confirm or cancel this booking?");
    expect(guard.deadEnded()).toBe(true);
  });

  it("is dead-ended when a write call was dropped as schema-invalid and nothing valid followed", () => {
    const guard = createDeadEndConfirmGuard();
    guard.writeCall(true);
    expect(guard.deadEnded()).toBe(true);
  });

  it("is not dead-ended once a valid write call arrives, even after asking to confirm", () => {
    const guard = createDeadEndConfirmGuard();
    guard.text("Please confirm or cancel.");
    guard.writeCall(false);
    expect(guard.deadEnded()).toBe(false);
  });

  it("is not dead-ended when a valid write call arrives after an earlier invalid one", () => {
    const guard = createDeadEndConfirmGuard();
    guard.writeCall(true);
    guard.writeCall(false);
    expect(guard.deadEnded()).toBe(false);
  });

  it("is not dead-ended on plain prose with no confirm/cancel phrasing", () => {
    const guard = createDeadEndConfirmGuard();
    guard.text("Here are tonight's available tables.");
    expect(guard.deadEnded()).toBe(false);
  });

  it("recognizes a confirm/cancel phrase split across streamed chunks", () => {
    const guard = createDeadEndConfirmGuard();
    guard.text("Please conf");
    guard.text("irm or canc");
    guard.text("el.");
    expect(guard.deadEnded()).toBe(true);
  });

  it("recognizes the localized Spanish and French confirm/cancel phrasing", () => {
    const es = createDeadEndConfirmGuard();
    es.text("¿Desea confirmar o cancelar esta reserva?");
    expect(es.deadEnded()).toBe(true);

    const fr = createDeadEndConfirmGuard();
    fr.text("Voulez-vous confirmer ou annuler cette réservation?");
    expect(fr.deadEnded()).toBe(true);
  });

  it("exports the exact notice text shown to staff on a dead end", () => {
    expect(NOTHING_PROPOSED_NOTICE).toBe(
      "Nothing was proposed, so there is nothing to confirm yet. Please ask again."
    );
  });
});
