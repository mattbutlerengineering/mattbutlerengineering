import { afterEach, beforeAll, beforeEach, describe, it, expect, vi } from "vitest";
import { fireEvent, screen, within, waitFor } from "@testing-library/react";
import { ApiClientError } from "@mbe/api-client";
import type { AvailabilityConfigV2State } from "@mbe/types";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("../../hooks/useRefreshAvailability.js", () => ({ useRefreshAvailability: () => refresh }));
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));

import { guestMessageField } from "./close-dialog-test-helpers.js";
import {
  DATE,
  IMPACT,
  NO_BOOKINGS,
  dialogElement,
  dropImpactAnswers,
  renderDialog,
  resetHarness,
  sent,
  setImpact,
  setImpactForFirstRuleOnly,
  settle,
  whenIs,
} from "./close-dialog-api-test-helpers.js";
import { fakeApi, flushPending } from "./closure-api-test-helpers.js";
import { fixtureConfigV2 } from "./test-fixture-v2.js";

const create = fakeApi.availability.createClosureV2;
const getImpact = fakeApi.availability.getClosureImpactV2;

const RESULT = {
  ruleId: "rule",
  version: 8,
  changeId: "c",
  outcomes: { cancel: 14, move: 0, keep_notify: 0, keep_silent: 0 },
};
const apiError = (status: number, code: string, extra: object = {}) =>
  new ApiClientError(
    { type: "about:blank", title: code, status, detail: "Refused.", code, ...extra } as never,
    "POST",
    "closures"
  );
const conflict = () =>
  apiError(409, "version-conflict", { detail: "Availability changed since you loaded it." });
const decisionRequired = () =>
  apiError(422, "decision-required", {
    detail: "Every affected group needs a choice.",
    groupKeys: [`${DATE}:closed`],
  });

const toStepTwo = (dialog: HTMLElement) => {
  fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
  fireEvent.click(within(dialog).getByRole("radio", { name: /Cancel, notify & refund/ }));
};
const saveCancel = (dialog: HTMLElement) =>
  fireEvent.click(within(dialog).getByRole("button", { name: "Close and cancel 14" }));

describe("CloseDialog: a retried or interrupted close (#7975)", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    resetHarness();
    refresh.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it("retries a lost response under the same key and rule id, then reports success", async () => {
    create.mockRejectedValueOnce(new Error("lost")).mockResolvedValueOnce(RESULT);
    const { onClose } = await renderDialog();
    const dialog = screen.getByRole("dialog");
    toStepTwo(dialog);
    saveCancel(dialog);
    expect(await within(dialog).findByText("Couldn't close")).toBeTruthy();

    saveCancel(dialog);

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const [first, second] = sent(create);
    expect(second!.idempotencyKey).toBe(first!.idempotencyKey);
    expect(second!.body.target.block.id).toBe(first!.body.target.block.id);
    expect(
      await screen.findByText("Closed on Thu, Dec 24 · 14 bookings cancelled and notified")
    ).toBeTruthy();
  });

  it("starts a new attempt when the Manager changes the request after a failure", async () => {
    create.mockRejectedValueOnce(new Error("lost")).mockResolvedValueOnce(RESULT);
    await renderDialog();
    const dialog = screen.getByRole("dialog");
    toStepTwo(dialog);
    saveCancel(dialog);
    await within(dialog).findByText("Couldn't close");

    fireEvent.click(within(dialog).getByRole("button", { name: "Back" }));
    await whenIs("Tonight");
    toStepTwo(dialog);
    saveCancel(dialog);

    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    const [first, second] = sent(create);
    expect(second!.idempotencyKey).not.toBe(first!.idempotencyKey);
    expect(second!.body.target.block.id).not.toBe(first!.body.target.block.id);
  });

  // A lost response may still have committed. A retry under the same key would replay it and
  // hide that the Manager's later edit was ignored, so an edit after a failed save is a new
  // attempt: the stale expected version then gets an honest conflict.
  const failFirstSave = async (dialog: HTMLElement) => {
    toStepTwo(dialog);
    saveCancel(dialog);
    await within(dialog).findByText("Couldn't close");
    fireEvent.click(within(dialog).getByRole("button", { name: "Back" }));
  };

  it("starts a new attempt, keeping the decisions, when the guest message changes after a failed save", async () => {
    create.mockRejectedValueOnce(new Error("lost")).mockResolvedValueOnce(RESULT);
    await renderDialog();
    const dialog = screen.getByRole("dialog");
    await failFirstSave(dialog);

    fireEvent.change(guestMessageField(), {
      target: { value: "Closed for the holiday" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    saveCancel(dialog);

    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    const [first, second] = sent(create);
    expect(second!.idempotencyKey).not.toBe(first!.idempotencyKey);
    expect(second!.body.target.block.id).not.toBe(first!.body.target.block.id);
    expect(second!.body.decisions).toEqual(first!.body.decisions);
  });

  it("starts a new attempt when a decision changes after a failed save", async () => {
    create.mockRejectedValueOnce(new Error("lost")).mockResolvedValueOnce(RESULT);
    await renderDialog();
    const dialog = screen.getByRole("dialog");
    toStepTwo(dialog);
    saveCancel(dialog);
    await within(dialog).findByText("Couldn't close");

    fireEvent.click(within(dialog).getByRole("radio", { name: "Keep them and notify" }));
    fireEvent.click(within(dialog).getByTestId("close-primary"));

    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    const [first, second] = sent(create);
    expect(second!.idempotencyKey).not.toBe(first!.idempotencyKey);
    expect(second!.body.target.block.id).not.toBe(first!.body.target.block.id);
  });

  it("keeps Step 2 and the choice when a decision changes after a failed save", async () => {
    // A new rule id would be a new impact query, with no answer yet.
    setImpactForFirstRuleOnly(IMPACT);
    create.mockRejectedValueOnce(new Error("lost")).mockResolvedValueOnce(RESULT);
    await renderDialog();
    const dialog = screen.getByRole("dialog");
    toStepTwo(dialog);
    saveCancel(dialog);
    await within(dialog).findByText("Couldn't close");

    fireEvent.click(within(dialog).getByRole("radio", { name: "Keep them and notify" }));
    await flushPending();

    expect(within(dialog).getByRole("radio", { name: "Keep them and notify" })).toBeChecked();
    const primary = within(dialog).getByTestId("close-primary");
    expect(primary).toBeEnabled();
    fireEvent.click(primary);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    expect(sent(create)[1]!.body.decisions).toEqual([
      expect.objectContaining({ groupKey: `${DATE}:closed`, action: "keep_notify" }),
    ]);
  });

  it("waits on Step 2, saving nothing, while the bookings to decide on are loading", async () => {
    const view = await renderDialog();
    const dialog = screen.getByRole("dialog");
    toStepTwo(dialog);

    getImpact.mockReturnValue(new Promise(() => {}));
    dropImpactAnswers();
    view.rerender(dialogElement());

    expect(await within(dialog).findByText("Loading the bookings…")).toBeTruthy();
    expect(within(dialog).getByTestId("close-primary")).toBeDisabled();
    fireEvent.click(within(dialog).getByTestId("close-primary"));
    await flushPending();
    expect(create).not.toHaveBeenCalled();
  });

  it("says so on Step 2, with the save disabled, when the bookings could not be read", async () => {
    const view = await renderDialog();
    const dialog = screen.getByRole("dialog");
    toStepTwo(dialog);

    getImpact.mockRejectedValue(new Error("down"));
    dropImpactAnswers();
    view.rerender(dialogElement());

    expect(await within(dialog).findByText(/Couldn't load the bookings/)).toBeTruthy();
    expect(within(dialog).getByTestId("close-primary")).toBeDisabled();
  });

  it("offers Check again on Step 1 when the bookings check failed, instead of a field to change", async () => {
    getImpact.mockRejectedValue(new Error("down"));
    await renderDialog();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Couldn't check existing reservations.")).toBeTruthy();
    expect(within(dialog).getByTestId("close-primary")).toBeDisabled();
    getImpact.mockClear();
    fireEvent.click(within(dialog).getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(getImpact).toHaveBeenCalledTimes(1));
    await settle();
    expect(getImpact).toHaveBeenCalledTimes(1);
  });

  describe("when an earlier attempt turns out to have been saved", () => {
    /** Attempt 1 cancels and loses its response; attempt 2 keeps and gets a 409. */
    const savedThenChanged = async () => {
      create.mockRejectedValueOnce(new Error("lost")).mockRejectedValueOnce(conflict());
      const onClose = vi.fn();
      const view = await renderDialog({ onClose });
      const dialog = screen.getByRole("dialog");
      toStepTwo(dialog);
      saveCancel(dialog);
      await within(dialog).findByText("Couldn't close");
      // The first response was lost but it committed; the Manager now picks the other choice.
      fireEvent.click(within(dialog).getByRole("radio", { name: "Keep them and notify" }));
      fireEvent.click(within(dialog).getByTestId("close-primary"));
      await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(refresh).toHaveBeenCalled());
      return { view, dialog, onClose };
    };
    const withRule = (id: string, version = 8): AvailabilityConfigV2State => ({
      config: fixtureConfigV2({
        availabilityBlocks: [
          {
            id,
            targetKind: "venue",
            startsOn: DATE,
            endsOn: DATE,
            repeatWeekdays: [],
            excludedDates: [],
            source: "manual",
          },
        ],
      }),
      version,
      source: "rows",
    });
    const withFirstRule = () => withRule(sent(create)[0]!.body.target.block.id);

    it("reports the first attempt's outcome, not a failure, and never says to try again", async () => {
      const { view, dialog, onClose } = await savedThenChanged();
      view.rerender(dialogElement(withFirstRule(), onClose));

      expect(await within(dialog).findByText("Already closed")).toBeTruthy();
      expect(within(dialog).getByText(/cancel 14/)).toBeTruthy();
      expect(within(dialog).getByText(/did not apply/)).toBeTruthy();
      // No failure alert, and nothing that invites another save.
      expect(within(dialog).queryByText("Couldn't close")).toBeNull();
      expect(within(dialog).queryByText(/try again/i)).toBeNull();
      expect(within(dialog).queryByText(/changed first by a teammate/i)).toBeNull();
      // The Step 2 form, still showing the second choice, is gone.
      expect(within(dialog).queryAllByRole("radio")).toHaveLength(0);
      expect(within(dialog).queryByRole("button", { name: /Close and/ })).toBeNull();
    });

    it("names the choices of the send that committed, not of an earlier send of the same rule id", async () => {
      create
        .mockRejectedValueOnce(decisionRequired()) // send 1: cancel, rolled back
        .mockRejectedValueOnce(new Error("lost")) // send 2: keep, same id, committed
        .mockRejectedValueOnce(conflict()); // send 3: a later edit
      const onClose = vi.fn();
      const view = await renderDialog({ onClose });
      const dialog = screen.getByRole("dialog");
      toStepTwo(dialog);
      saveCancel(dialog);
      await within(dialog).findByText(/bookings changed while you were deciding/i);

      // The choices were cleared and the rule id kept: the Manager now keeps the guests.
      fireEvent.click(within(dialog).getByRole("radio", { name: "Keep them and notify" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Close and keep 14" }));
      await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
      expect(sent(create)[1]!.body.target.block.id).toBe(sent(create)[0]!.body.target.block.id);
      await within(dialog).findByText("Couldn't close");

      // Send 2 committed with its response lost; an edit is sent, and gets a 409.
      fireEvent.click(within(dialog).getByRole("radio", { name: /Cancel, notify & refund/ }));
      fireEvent.click(within(dialog).getByTestId("close-primary"));
      await waitFor(() => expect(create).toHaveBeenCalledTimes(3));
      await waitFor(() => expect(refresh).toHaveBeenCalled());

      view.rerender(dialogElement(withRule(sent(create)[1]!.body.target.block.id), onClose));

      expect(await within(dialog).findByText(/keep 14/)).toBeTruthy();
      expect(within(dialog).queryByText(/cancel 14/)).toBeNull();
    });

    it("saves nothing more and closes, refreshing the calendar, on Done", async () => {
      const { view, dialog, onClose } = await savedThenChanged();
      view.rerender(dialogElement(withFirstRule(), onClose));
      refresh.mockClear();

      fireEvent.click(await within(dialog).findByRole("button", { name: "Done" }));

      expect(create).toHaveBeenCalledTimes(2);
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(refresh).toHaveBeenCalled();
    });

    it("leaves at once on Escape, without asking to discard, and refreshes", async () => {
      const { view, dialog, onClose } = await savedThenChanged();
      view.rerender(dialogElement(withFirstRule(), onClose));
      await within(dialog).findByText("Already closed");
      refresh.mockClear();

      fireEvent.keyDown(document, { key: "Escape" });

      expect(screen.queryByRole("alertdialog", { name: /Discard|Leave/ })).toBeNull();
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(refresh).toHaveBeenCalled();
    });
  });

  it("says on a 409 to save again, which works, not to close and lose the edit (#8032)", async () => {
    create.mockRejectedValueOnce(conflict());
    await renderDialog();
    const dialog = screen.getByRole("dialog");
    toStepTwo(dialog);
    saveCancel(dialog);

    // Loading, not loaded: the reload can fail, and then this sentence is all that is left.
    expect(await within(dialog).findByText(/loading the latest.*save again/)).toBeTruthy();
    expect(within(dialog).queryByText(/Close this dialog/)).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Close and cancel 14" })).toBeEnabled();
  });

  describe("when the server says this attempt already committed (closure-exists)", () => {
    const alreadyCommitted = () =>
      apiError(409, "closure-exists", { detail: "This closure already exists." });

    it("shows the settled maybe-saved text, the same one a lost response gets", async () => {
      create.mockRejectedValueOnce(alreadyCommitted());
      await renderDialog();
      const dialog = screen.getByRole("dialog");
      toStepTwo(dialog);
      saveCancel(dialog);

      expect(
        await within(dialog).findByText(/may have gone through and cancelled guests/)
      ).toBeTruthy();
      expect(within(dialog).queryByText(/already saved/)).toBeNull();
    });

    it("never sends a changed choice before the reloaded config shows the closure", async () => {
      create.mockRejectedValueOnce(alreadyCommitted()).mockResolvedValue(RESULT);
      await renderDialog();
      const dialog = screen.getByRole("dialog");
      toStepTwo(dialog);
      saveCancel(dialog);
      await within(dialog).findByText(/may have gone through/);
      expect(refresh).toHaveBeenCalled();

      // The config has not reloaded yet (`refresh` is a spy): the dialog still has to hold.
      fireEvent.click(within(dialog).getByRole("radio", { name: "Keep them and notify" }));
      expect(within(dialog).getByTestId("close-primary")).toBeDisabled();
      fireEvent.click(within(dialog).getByTestId("close-primary"));
      await flushPending();
      expect(create).toHaveBeenCalledTimes(1);
    });

    it("lets an unchanged retry go out under the same key: the replay tells the truth", async () => {
      create.mockRejectedValueOnce(alreadyCommitted()).mockResolvedValue(RESULT);
      await renderDialog();
      const dialog = screen.getByRole("dialog");
      toStepTwo(dialog);
      saveCancel(dialog);
      await within(dialog).findByText(/may have gone through/);

      expect(within(dialog).getByTestId("close-primary")).toBeEnabled();
      fireEvent.click(within(dialog).getByTestId("close-primary"));
      await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
      const [first, second] = sent(create);
      expect(second!.idempotencyKey).toBe(first!.idempotencyKey);
    });

    it("sends a new request under a new key even when the config never reloads", async () => {
      create.mockRejectedValueOnce(alreadyCommitted()).mockResolvedValue(RESULT);
      await renderDialog();
      const dialog = screen.getByRole("dialog");
      toStepTwo(dialog);
      saveCancel(dialog);
      await within(dialog).findByText(/may have gone through/);

      fireEvent.click(within(dialog).getByRole("button", { name: "Back" }));
      await whenIs("Tonight");
      toStepTwo(dialog);
      expect(within(dialog).getByTestId("close-primary")).toBeEnabled();
      fireEvent.click(within(dialog).getByTestId("close-primary"));
      await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
      const [first, second] = sent(create);
      expect(second!.idempotencyKey).not.toBe(first!.idempotencyKey);
    });
  });

  it("says a lost response may have gone through (#8032)", async () => {
    create.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await renderDialog();
    const dialog = screen.getByRole("dialog");
    toStepTwo(dialog);
    saveCancel(dialog);

    expect(
      await within(dialog).findByText(/may have gone through and cancelled guests/)
    ).toBeTruthy();
    expect(within(dialog).queryByText(/Can't reach/)).toBeNull();
  });

  it("does not promise nothing changed on a 502, which may have committed (#7978)", async () => {
    create.mockRejectedValueOnce(apiError(502, "bad-gateway", { detail: "Bad gateway" }));
    await renderDialog();
    const dialog = screen.getByRole("dialog");
    toStepTwo(dialog);
    saveCancel(dialog);

    expect(await within(dialog).findByText(/may have gone through/)).toBeTruthy();
    expect(within(dialog).queryByText(/nothing was changed/)).toBeNull();
  });

  describe("leaving after a save that may have gone through", () => {
    it("says nothing was closed after a refusal that decided nothing (#7978)", async () => {
      create.mockRejectedValueOnce(decisionRequired());
      await renderDialog();
      const dialog = screen.getByRole("dialog");
      toStepTwo(dialog);
      saveCancel(dialog);
      await within(dialog).findByText(/bookings changed while you were deciding/i);

      fireEvent.keyDown(document, { key: "Escape" });

      const ask = screen.getByRole("alertdialog", { name: "Discard this closure?" });
      expect(within(ask).getByText(/Nothing has been closed/)).toBeTruthy();
    });

    it("keeps the warning when a lost response came before that refusal (#7978)", async () => {
      create.mockRejectedValueOnce(new Error("lost")).mockRejectedValueOnce(decisionRequired());
      await renderDialog();
      const dialog = screen.getByRole("dialog");
      toStepTwo(dialog);
      saveCancel(dialog);
      await within(dialog).findByText("Couldn't close");
      saveCancel(dialog);
      await within(dialog).findByText(/bookings changed while you were deciding/i);

      fireEvent.keyDown(document, { key: "Escape" });

      const ask = screen.getByRole("alertdialog", { name: "Leave this closure?" });
      expect(within(ask).getByText(/may have gone through/)).toBeTruthy();
    });

    it("asks in words that say it may have saved, then refreshes the calendar on leaving", async () => {
      create.mockRejectedValueOnce(new Error("lost"));
      const { onClose } = await renderDialog();
      const dialog = screen.getByRole("dialog");
      toStepTwo(dialog);
      saveCancel(dialog);
      await within(dialog).findByText("Couldn't close");
      refresh.mockClear();

      fireEvent.keyDown(document, { key: "Escape" });

      const ask = screen.getByRole("alertdialog", { name: "Leave this closure?" });
      expect(screen.queryByText("Nothing has been closed.", { exact: false })).toBeNull();
      expect(within(ask).getByText(/may have gone through/)).toBeTruthy();
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.click(within(ask).getByRole("button", { name: "Leave" }));
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(refresh).toHaveBeenCalled();
    });

    it("asks even when nothing was edited, since a save was attempted", async () => {
      setImpact(NO_BOOKINGS);
      create.mockRejectedValueOnce(new Error("lost"));
      const { onClose } = await renderDialog();
      const dialog = screen.getByRole("dialog");
      fireEvent.click(within(dialog).getByTestId("close-primary"));
      await within(dialog).findByText("Couldn't close");

      fireEvent.click(within(dialog).getByRole("button", { name: "Don't close" }));

      expect(screen.getByRole("alertdialog", { name: "Leave this closure?" })).toBeTruthy();
      expect(onClose).not.toHaveBeenCalled();
    });

    it("does not refresh when the Manager never saved", async () => {
      const { onClose } = await renderDialog();
      refresh.mockClear();

      fireEvent.keyDown(document, { key: "Escape" });
      await flushPending();

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(refresh).not.toHaveBeenCalled();
    });
  });

  it("keeps one attempt across edits made before the first save", async () => {
    create.mockResolvedValueOnce(RESULT);
    await renderDialog();
    const dialog = screen.getByRole("dialog");
    fireEvent.change(guestMessageField(), {
      target: { value: "Closed for the holiday" },
    });
    toStepTwo(dialog);
    fireEvent.click(within(dialog).getByRole("radio", { name: "Keep them and notify" }));
    fireEvent.click(within(dialog).getByRole("radio", { name: /Cancel, notify & refund/ }));
    fireEvent.click(within(dialog).getByTestId("close-primary"));

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(sent(create)[0]!.body.target.block.id).toBeTruthy();
  });

  it("keeps the decisions when only the guest message changes", async () => {
    await renderDialog();
    const dialog = screen.getByRole("dialog");
    toStepTwo(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Back" }));

    fireEvent.change(guestMessageField(), {
      target: { value: "Closed for the holiday" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));

    expect(within(dialog).getByTestId("close-primary")).toHaveTextContent(/^Close and cancel 14$/);
  });

  it("clears the decisions when what or when changes", async () => {
    await renderDialog();
    const dialog = screen.getByRole("dialog");
    toStepTwo(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Back" }));

    await whenIs("Tonight");
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));

    expect(within(dialog).getByTestId("close-primary")).toHaveTextContent(
      /^Choose for each group$/
    );
  });

  it("asks before Escape throws away an edited draft", async () => {
    const { onClose } = await renderDialog();
    fireEvent.change(guestMessageField(), {
      target: { value: "Closed for the holiday" },
    });

    fireEvent.keyDown(document, { key: "Escape" });

    expect(onClose).not.toHaveBeenCalled();
    const ask = screen.getByRole("alertdialog", { name: "Discard this closure?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Close the venue" })).toBeTruthy();

    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(
      within(screen.getByRole("alertdialog", { name: "Discard this closure?" })).getByRole(
        "button",
        { name: "Discard" }
      )
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes straight away on Escape when nothing was edited", async () => {
    const { onClose } = await renderDialog();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("routes the backdrop and the X through the discard guard", async () => {
    const { onClose } = await renderDialog();
    const dialog = screen.getByRole("dialog");
    fireEvent.change(guestMessageField(), {
      target: { value: "Closed for the holiday" },
    });

    fireEvent.click(dialog.parentElement!);
    expect(screen.getByRole("alertdialog", { name: "Discard this closure?" })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));

    fireEvent.click(within(dialog).getByRole("button", { name: "Close dialog" }));
    expect(screen.getByRole("alertdialog", { name: "Discard this closure?" })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  describe("while the save is in flight", () => {
    /** A save the server never answers, sent from Step 1 (nothing booked) or from Step 2. */
    const startSave = async (fromStepTwo: boolean) => {
      create.mockReturnValue(new Promise(() => {}));
      const view = await renderDialog();
      const dialog = screen.getByRole("dialog");
      if (fromStepTwo) {
        toStepTwo(dialog);
        saveCancel(dialog);
      } else {
        fireEvent.click(within(dialog).getByTestId("close-primary"));
      }
      await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
      return { ...view, dialog };
    };

    it("locks Escape and Cancel", async () => {
      setImpact(NO_BOOKINGS);
      const { onClose, dialog } = await startSave(false);
      await waitFor(() =>
        expect(within(dialog).getByRole("button", { name: "Don't close" })).toBeDisabled()
      );

      fireEvent.keyDown(document, { key: "Escape" });
      await flushPending();

      expect(onClose).not.toHaveBeenCalled();
    });

    it("ignores the backdrop and the X", async () => {
      setImpact(NO_BOOKINGS);
      const { onClose, dialog } = await startSave(false);
      await waitFor(() =>
        expect(within(dialog).getByRole("button", { name: "Don't close" })).toBeDisabled()
      );

      fireEvent.click(dialog.parentElement!);
      fireEvent.click(within(dialog).getByRole("button", { name: "Close dialog" }));
      await flushPending();

      expect(onClose).not.toHaveBeenCalled();
    });

    it("locks What and When on step 1", async () => {
      setImpact(NO_BOOKINGS);
      const { dialog } = await startSave(false);

      await waitFor(() =>
        expect(within(dialog).getByRole("combobox", { name: "When" })).toBeDisabled()
      );
    });

    it("locks the decisions on step 2", async () => {
      const { dialog } = await startSave(true);

      await waitFor(() => {
        for (const radio of within(dialog).getAllByRole("radio")) expect(radio).toBeDisabled();
      });
    });

    it("disables Back on step 2", async () => {
      const { dialog } = await startSave(true);

      await waitFor(() =>
        expect(within(dialog).getByRole("button", { name: "Back" })).toBeDisabled()
      );
    });
  });
});
