import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const dispose = vi.fn();
const setStep = vi.fn();
const start = vi.fn(() => ({ setStep, dispose }));
vi.mock("./passage-scene", () => ({ startPassageScene: start }));

import { PassageCanvas } from "./PassageCanvas";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("PassageCanvas", () => {
  it("renders a decorative canvas that holds no accessible fact", () => {
    const { container } = render(<PassageCanvas step={{ gate: 2, outcome: "booked" }} />);
    const canvas = container.querySelector("canvas");
    expect(canvas).not.toBeNull();
    expect(canvas!.getAttribute("aria-hidden")).toBe("true");
    expect(canvas!.getAttribute("role")).toBeNull();
  });

  it("loads the scene on demand, forwards step changes and disposes on unmount", async () => {
    const { rerender, unmount } = render(<PassageCanvas step={{ gate: 1, outcome: "booked" }} />);
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    rerender(<PassageCanvas step={{ gate: 4, outcome: "refused" }} />);
    await waitFor(() => expect(setStep).toHaveBeenCalledWith({ gate: 4, outcome: "refused" }));
    unmount();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("disposes a scene that finishes loading after unmount", async () => {
    const { unmount } = render(<PassageCanvas step={{ gate: 1, outcome: "booked" }} />);
    unmount();
    await waitFor(() => expect(dispose).toHaveBeenCalledTimes(1));
  });
});
