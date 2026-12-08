import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RouterProvider, createMemoryRouter } from "react-router";
import { renderWithBack, tabCloseAsks } from "./draft-leave-testing.js";
import { useDraftGuard, type DraftGuardOptions } from "./use-draft-guard.js";

const TITLE = "Discard your changes?";

/** A surface with one in-surface move, whose draft is derived (`dirty`) or reported. */
function Surface(props: DraftGuardOptions<string>) {
  const guard = useDraftGuard<string>({ title: TITLE, ...props });
  return (
    <>
      <button type="button" onClick={() => guard.setDirty(true)}>
        Type
      </button>
      <button type="button" onClick={() => guard.request("next day")}>
        Move
      </button>
      <button type="button" onClick={() => guard.release("saved")}>
        Saved
      </button>
      {guard.element}
    </>
  );
}

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const prompt = () => screen.queryByRole("alertdialog");

describe("useDraftGuard", () => {
  describe("a move inside the surface", () => {
    function setup(options: DraftGuardOptions<string> = {}) {
      const onMove = vi.fn();
      render(<Surface onMove={onMove} {...options} />);
      return onMove;
    }

    it("goes ahead at once with no draft", () => {
      const onMove = setup();
      press("Move");
      expect(onMove).toHaveBeenCalledWith("next day");
      expect(prompt()).not.toBeInTheDocument();
    });

    it("is held while there is a draft, and Keep editing drops the move", async () => {
      const onMove = setup();
      press("Type");
      press("Move");
      expect(screen.getByRole("alertdialog", { name: TITLE })).toBeInTheDocument();
      press("Keep editing");
      await waitFor(() => expect(prompt()).not.toBeInTheDocument());
      expect(onMove).not.toHaveBeenCalled();
      expect(tabCloseAsks()).toBe(true);
    });

    it("is made on Discard, and the reported draft is gone", () => {
      const onMove = setup();
      press("Type");
      press("Move");
      press("Discard");
      expect(onMove).toHaveBeenCalledWith("next day");
      expect(tabCloseAsks()).toBe(false);
    });

    it("follows a dirtiness the surface passes in", () => {
      const onMove = setup({ dirty: true });
      press("Move");
      expect(onMove).not.toHaveBeenCalled();
      expect(prompt()).toBeInTheDocument();
    });

    it("is made without asking on release, as after a save", () => {
      const onMove = setup();
      press("Type");
      press("Saved");
      expect(onMove).toHaveBeenCalledWith("saved");
      expect(prompt()).not.toBeInTheDocument();
      expect(tabCloseAsks()).toBe(false);
    });
  });

  describe("tab close", () => {
    it("asks only while there is a draft, with or without a router", () => {
      render(<Surface />);
      expect(tabCloseAsks()).toBe(false);
      press("Type");
      expect(tabCloseAsks()).toBe(true);
    });
  });

  describe("a route change", () => {
    it("asks before Back, says the whole page's changes go, and Discard leaves", async () => {
      const router = renderWithBack(<Surface dirty />);
      await act(() => router.navigate(-1));
      const dialog = screen.getByRole("alertdialog", { name: TITLE });
      expect(dialog).toHaveTextContent("All unsaved changes on this page will be lost.");
      expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
      await act(async () => press("Discard"));
      expect(screen.getByText("Page before")).toBeInTheDocument();
    });

    it("lets a clean surface go", async () => {
      const router = renderWithBack(<Surface />);
      await act(() => router.navigate(-1));
      expect(screen.getByText("Page before")).toBeInTheDocument();
    });

    // A router consults only the last blocker registered, so a clean guard must not register one.
    it("is not shadowed by a clean guard mounted after a dirty one", async () => {
      const router = renderWithBack(
        <>
          <Surface dirty />
          <Surface dirty={false} />
        </>
      );
      await act(() => router.navigate(-1));
      expect(screen.getByRole("alertdialog", { name: TITLE })).toBeInTheDocument();
      expect(router.state.location.pathname).toBe("/here");
    });

    it("ignores a change of search params on the same page", async () => {
      const router = createMemoryRouter([{ path: "/", element: <Surface dirty /> }]);
      render(<RouterProvider router={router} />);
      await act(() => router.navigate("/?day=2"));
      expect(prompt()).not.toBeInTheDocument();
      expect(router.state.location.search).toBe("?day=2");
    });

    it("offers Save, and leaves once it has saved", async () => {
      const onSave = vi.fn(() => Promise.resolve(true));
      const router = renderWithBack(<Surface dirty onSave={onSave} />);
      await act(() => router.navigate(-1));
      press("Save");
      await waitFor(() => expect(screen.getByText("Page before")).toBeInTheDocument());
      expect(onSave).toHaveBeenCalledTimes(1);
    });

    it("stays, with the draft, when the save did not go through", async () => {
      const router = renderWithBack(<Surface dirty onSave={() => Promise.resolve(false)} />);
      await act(() => router.navigate(-1));
      press("Save");
      await waitFor(() => expect(prompt()).not.toBeInTheDocument());
      expect(router.state.location.pathname).toBe("/here");
    });
  });
});
