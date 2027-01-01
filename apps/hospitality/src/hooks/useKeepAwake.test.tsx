import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { KeepAwake } from "../components/KeepAwake.js";
import { useKeepAwake } from "./useKeepAwake.js";

const Host = ({ shown = true }) => {
  const control = useKeepAwake();
  return shown ? <KeepAwake {...control} /> : null;
};

const lock = () => Object.assign(new EventTarget(), { release: vi.fn(), released: false });
const toggle = () => screen.getByRole("switch", { name: "Keep screen awake" });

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
  const { unmount } = render(<Host />);
  expect(request).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.click(toggle());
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
  render(<Host />);
  fireEvent.click(toggle());
  fireEvent.click(toggle());
  await waitFor(() => expect(late.release).toHaveBeenCalledOnce());
  expect(toggle()).not.toBeChecked();
});

it("reports a denied request without claiming the screen will stay on", async () => {
  vi.stubGlobal("navigator", {
    wakeLock: { request: vi.fn().mockRejectedValue(new DOMException()) },
  });
  render(<Host />);
  fireEvent.click(toggle());
  expect(await screen.findByRole("alert")).toHaveTextContent(/couldn’t keep the screen awake/);
  expect(toggle()).not.toBeChecked();
});

it("turns off and says so when the system takes the lock back", async () => {
  const taken = lock();
  vi.stubGlobal("navigator", { wakeLock: { request: vi.fn().mockResolvedValue(taken) } });
  render(<Host />);
  await act(async () => {
    fireEvent.click(toggle());
  });
  expect(toggle()).toBeChecked();
  act(() => {
    taken.dispatchEvent(new Event("release"));
  });
  expect(toggle()).not.toBeChecked();
  expect(screen.getByRole("alert")).toHaveTextContent(/couldn’t keep the screen awake/);
});

it("stays on while the switch moves to another place on the page", async () => {
  const held = lock();
  vi.stubGlobal("navigator", { wakeLock: { request: vi.fn().mockResolvedValue(held) } });
  const { rerender } = render(<Host />);
  await act(async () => {
    fireEvent.click(toggle());
  });
  rerender(<Host shown={false} />);
  rerender(<Host />);
  expect(held.release).not.toHaveBeenCalled();
  expect(toggle()).toBeChecked();
});

it("offers nothing on a device that cannot do it", () => {
  vi.stubGlobal("navigator", {});
  render(<Host />);
  expect(screen.queryByRole("switch")).toBeNull();
});
