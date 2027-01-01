import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { KeepAwake } from "./KeepAwake.js";

const lock = () => Object.assign(new EventTarget(), { release: vi.fn(), released: false });
const button = () => screen.getByRole("button", { name: "Keep screen awake" });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("requests only on opt-in, releases in the background, and resumes until navigation", async () => {
  const first = lock();
  const second = lock();
  const request = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  vi.stubGlobal("navigator", { wakeLock: { request } });
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const { unmount } = render(<KeepAwake />);
  expect(request).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.click(button());
  });
  expect(request).toHaveBeenCalledWith("screen");
  hidden.mockReturnValue(true);
  fireEvent(document, new Event("visibilitychange"));
  expect(first.release).toHaveBeenCalledOnce();
  hidden.mockReturnValue(false);
  await act(async () => {
    fireEvent(document, new Event("visibilitychange"));
  });
  expect(request).toHaveBeenCalledTimes(2);
  unmount();
  expect(second.release).toHaveBeenCalledOnce();
});

it("releases a late grant if the user toggled off while the request was pending", async () => {
  const late = lock();
  const request = vi.fn().mockResolvedValue(late);
  vi.stubGlobal("navigator", { wakeLock: { request } });
  render(<KeepAwake />);
  fireEvent.click(button());
  fireEvent.click(button());
  await waitFor(() => expect(late.release).toHaveBeenCalledOnce());
  expect(button()).toHaveAttribute("aria-pressed", "false");
});

it("reports a denied request without claiming the screen will stay on", async () => {
  vi.stubGlobal("navigator", {
    wakeLock: { request: vi.fn().mockRejectedValue(new DOMException()) },
  });
  render(<KeepAwake />);
  fireEvent.click(button());
  expect(await screen.findByRole("status")).toHaveTextContent(/couldn’t keep the screen awake/);
  expect(button()).toHaveAttribute("aria-pressed", "false");
});
