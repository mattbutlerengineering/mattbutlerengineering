import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useSpecsApi } from "./useSpecsApi.js";
import type { StoredSpec } from "../types.js";

// Shared mock for all api-client method calls
const mockGet = vi.fn();
const mockPost = vi.fn();
const mockPatch = vi.fn();
const mockDelete = vi.fn();

// One stable client object, mirroring the real useApi()'s useMemo — a fresh
// object on every call would give fetchSpecs a new identity on every render,
// re-firing the mount effect in a loop once a fetch failure's new Error
// reference (unlike the isLoading boolean) stops React from bailing out.
const mockClient = {
  get: mockGet,
  post: mockPost,
  patch: mockPatch,
  delete: mockDelete,
  request: mockGet,
  getOne: mockGet,
  postOne: mockPost,
  patchOne: mockPatch,
};

// Mock the single seam hook — no component test should mock client construction directly.
vi.mock("./useApi.js", () => ({
  useApi: () => mockClient,
}));

function makeSpec(overrides?: Partial<StoredSpec>): StoredSpec {
  return {
    id: "spec-1",
    userId: "user-1",
    prompt: "A button",
    spec: { type: "Button" },
    rawLines: ['{"type":"Button"}'],
    isFavorite: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
  mockPatch.mockReset();
  mockDelete.mockReset();
});

describe("useSpecsApi — initial state", () => {
  it("starts with isLoading=true and empty specs array", async () => {
    // Never resolve so we can check loading state
    mockGet.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useSpecsApi());
    expect(result.current.isLoading).toBe(true);
    expect(result.current.specs).toEqual([]);
  });
});

describe("useSpecsApi — uses ApiClient not raw fetch", () => {
  it("calls ApiClient.get for fetchSpecs (not globalThis.fetch)", async () => {
    const spec = makeSpec();
    mockGet.mockResolvedValue({ data: [spec] });
    const { result } = renderHook(() => useSpecsApi());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    // ApiClient.get was called with the specs endpoint
    expect(mockGet).toHaveBeenCalledWith("/api/gen/specs");
  });
});

describe("useSpecsApi — fetchSpecs", () => {
  it("populates specs from API response and sets isLoading=false", async () => {
    const spec = makeSpec();
    mockGet.mockResolvedValue({ data: [spec] });
    const { result } = renderHook(() => useSpecsApi());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.specs).toHaveLength(1);
    expect(result.current.specs[0]!.id).toBe("spec-1");
  });

  it("sets isLoading=false and leaves specs empty on fetch error", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockGet.mockRejectedValue(new Error("Network error"));
    const { result } = renderHook(() => useSpecsApi());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.specs).toEqual([]);
    expect(consoleSpy).toHaveBeenCalledWith("[useSpecsApi] fetchSpecs error:", expect.any(Error));
    consoleSpy.mockRestore();
  });

  it("exposes the fetch error so the UI can show a deliberate error state (#7463)", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockGet.mockRejectedValue(new Error("Network error"));
    const { result } = renderHook(() => useSpecsApi());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.error?.message).toBe("Network error");
    expect(consoleSpy).toHaveBeenCalledWith("[useSpecsApi] fetchSpecs error:", expect.any(Error));
    consoleSpy.mockRestore();
  });

  it("clears a previous fetch error once a retry succeeds", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockGet.mockRejectedValueOnce(new Error("Network error"));
    const { result } = renderHook(() => useSpecsApi());
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));

    mockGet.mockResolvedValueOnce({ data: [makeSpec()] });
    await act(async () => {
      await result.current.fetchSpecs();
    });

    expect(result.current.error).toBeNull();
    expect(result.current.specs).toHaveLength(1);
    expect(consoleSpy).toHaveBeenCalledWith("[useSpecsApi] fetchSpecs error:", expect.any(Error));
    consoleSpy.mockRestore();
  });

  it("ignores an older fetch that resolves or rejects after a newer retry", async () => {
    let resolveFirst!: (val: { data: StoredSpec[] }) => void;
    const firstPromise = new Promise<{ data: StoredSpec[] }>((resolve) => {
      resolveFirst = resolve;
    });
    mockGet.mockReturnValueOnce(firstPromise);

    const { result } = renderHook(() => useSpecsApi());
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(1));

    const freshSpec = makeSpec({ id: "fresh" });
    mockGet.mockResolvedValueOnce({ data: [freshSpec] });
    await act(async () => {
      await result.current.fetchSpecs();
    });
    expect(result.current.specs.map((s) => s.id)).toEqual(["fresh"]);

    await act(async () => {
      resolveFirst({ data: [makeSpec({ id: "stale" })] });
      await firstPromise;
    });

    expect(result.current.specs.map((s) => s.id)).toEqual(["fresh"]);
    expect(result.current.error).toBeNull();
  });

  it("ignores a stale fetch rejection after a newer retry succeeds", async () => {
    let rejectFirst!: (err: unknown) => void;
    const firstPromise = new Promise<{ data: StoredSpec[] }>((_resolve, reject) => {
      rejectFirst = reject;
    });
    mockGet.mockReturnValueOnce(firstPromise);

    const { result } = renderHook(() => useSpecsApi());
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(1));

    const freshSpec = makeSpec({ id: "fresh" });
    mockGet.mockResolvedValueOnce({ data: [freshSpec] });
    await act(async () => {
      await result.current.fetchSpecs();
    });

    await act(async () => {
      rejectFirst(new Error("stale failure"));
      await Promise.allSettled([firstPromise]);
    });

    expect(result.current.specs.map((s) => s.id)).toEqual(["fresh"]);
    expect(result.current.error).toBeNull();
  });

  it("cancels the mount fetch if unmounted before the microtask runs", async () => {
    mockGet.mockResolvedValue({ data: [] });
    const { unmount } = renderHook(() => useSpecsApi());
    unmount();
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockGet).not.toHaveBeenCalled();
  });
});

describe("useSpecsApi — saveSpec", () => {
  it("adds the new spec to the front of the list", async () => {
    const existing = makeSpec({ id: "old-1" });
    mockGet.mockResolvedValueOnce({ data: [existing] });

    const { result } = renderHook(() => useSpecsApi());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const created = makeSpec({ id: "new-1", prompt: "New prompt" });
    mockPost.mockResolvedValueOnce({ data: created });

    await act(async () => {
      await result.current.saveSpec({
        prompt: "New prompt",
        spec: { type: "Text" },
        rawLines: ['{"type":"Text"}'],
      });
    });

    expect(result.current.specs).toHaveLength(2);
    expect(result.current.specs[0]!.id).toBe("new-1");
    expect(result.current.specs[1]!.id).toBe("old-1");
  });

  it("returns the created spec without updating state if unmounted while saving", async () => {
    mockGet.mockResolvedValueOnce({ data: [] });
    let resolvePost!: (val: { data: StoredSpec }) => void;
    mockPost.mockReturnValueOnce(
      new Promise<{ data: StoredSpec }>((resolve) => {
        resolvePost = resolve;
      })
    );

    const { result, unmount } = renderHook(() => useSpecsApi());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const created = makeSpec({ id: "late-1" });
    let savePromise!: Promise<StoredSpec>;
    act(() => {
      savePromise = result.current.saveSpec({ prompt: "Late", spec: {}, rawLines: [] });
    });
    unmount();

    const returned = await act(async () => {
      resolvePost({ data: created });
      return savePromise;
    });
    expect(returned.id).toBe("late-1");
  });
});

describe("useSpecsApi — toggleFavorite", () => {
  it("optimistically flips isFavorite", async () => {
    const spec = makeSpec({ isFavorite: false });
    mockGet.mockResolvedValueOnce({ data: [spec] });

    const { result } = renderHook(() => useSpecsApi());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // The PATCH call resolves successfully
    mockPatch.mockResolvedValueOnce({});

    await act(async () => {
      await result.current.toggleFavorite("spec-1");
    });

    expect(result.current.specs[0]!.isFavorite).toBe(true);
  });

  it("reverts optimistic update on API error", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const spec = makeSpec({ isFavorite: false });
    mockGet.mockResolvedValueOnce({ data: [spec] });

    const { result } = renderHook(() => useSpecsApi());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // The PATCH call fails
    mockPatch.mockRejectedValueOnce(new Error("Server Error"));

    await act(async () => {
      await result.current.toggleFavorite("spec-1");
    });

    // Should be reverted back to false
    expect(result.current.specs[0]!.isFavorite).toBe(false);
    expect(consoleSpy).toHaveBeenCalledWith(
      "[useSpecsApi] toggleFavorite error:",
      expect.any(Error)
    );
    consoleSpy.mockRestore();
  });

  it("URL-encodes spec IDs with reserved characters", async () => {
    const id = "spec/1?a=b#c";
    mockGet.mockResolvedValueOnce({ data: [makeSpec({ id })] });
    mockPatch.mockResolvedValueOnce({});

    const { result } = renderHook(() => useSpecsApi());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await result.current.toggleFavorite(id);
    });

    expect(mockPatch).toHaveBeenCalledWith(`/api/gen/specs/${encodeURIComponent(id)}/favorite`, {});
  });

  it("handles a rejected toggleFavorite after unmount without throwing", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockGet.mockResolvedValueOnce({ data: [makeSpec({ id: "spec-1" })] });
    let rejectPatch!: (err: unknown) => void;
    mockPatch.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectPatch = reject;
      })
    );

    const { result, unmount } = renderHook(() => useSpecsApi());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.toggleFavorite("spec-1");
    });
    unmount();

    await act(async () => {
      rejectPatch(new Error("boom"));
      await pending;
    });
    consoleSpy.mockRestore();
  });
});

describe("useSpecsApi — deleteSpec", () => {
  it("removes spec optimistically", async () => {
    const spec1 = makeSpec({ id: "spec-1" });
    const spec2 = makeSpec({ id: "spec-2", prompt: "Another" });
    mockGet.mockResolvedValueOnce({ data: [spec1, spec2] });

    const { result } = renderHook(() => useSpecsApi());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    mockDelete.mockResolvedValueOnce({});

    await act(async () => {
      await result.current.deleteSpec("spec-1");
    });

    expect(result.current.specs).toHaveLength(1);
    expect(result.current.specs[0]!.id).toBe("spec-2");
  });

  it("reverts optimistic removal on API error", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const spec = makeSpec();
    mockGet.mockResolvedValueOnce({ data: [spec] });

    const { result } = renderHook(() => useSpecsApi());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    mockDelete.mockRejectedValueOnce(new Error("Server Error"));

    await act(async () => {
      await result.current.deleteSpec("spec-1");
    });

    expect(result.current.specs).toHaveLength(1);
    expect(result.current.specs[0]!.id).toBe("spec-1");
    expect(consoleSpy).toHaveBeenCalledWith("[useSpecsApi] deleteSpec error:", expect.any(Error));
    consoleSpy.mockRestore();
  });

  it("concurrent deletes: A fails, B succeeds — B stays deleted, A is restored", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const specA = makeSpec({ id: "spec-a", prompt: "Spec A" });
    const specB = makeSpec({ id: "spec-b", prompt: "Spec B" });
    mockGet.mockResolvedValueOnce({ data: [specA, specB] });

    const { result } = renderHook(() => useSpecsApi());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // Delete B resolves immediately (success), A rejects after a delay (failure)
    let rejectDeleteA!: (e: unknown) => void;
    const deleteAPromise = new Promise((_resolve, reject) => {
      rejectDeleteA = reject;
    });

    mockDelete
      .mockReturnValueOnce(deleteAPromise) // A — will fail
      .mockResolvedValueOnce({}); // B — succeeds immediately

    await act(async () => {
      // Fire both deletes without awaiting them individually
      const pendingA = result.current.deleteSpec("spec-a");
      const pendingB = result.current.deleteSpec("spec-b");

      // Let B succeed, then fail A
      rejectDeleteA(new Error("Server Error"));
      await Promise.allSettled([pendingA, pendingB]);
    });

    const ids = result.current.specs.map((s) => s.id);
    // A must be restored (its delete failed), B must stay gone (its delete succeeded)
    expect(ids).toContain("spec-a");
    expect(ids).not.toContain("spec-b");
    expect(consoleSpy).toHaveBeenCalledWith("[useSpecsApi] deleteSpec error:", expect.any(Error));
    consoleSpy.mockRestore();
  });

  it("restores a failed delete at its original index instead of appending to the end", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const spec1 = makeSpec({ id: "spec-1" });
    const spec2 = makeSpec({ id: "spec-2" });
    const spec3 = makeSpec({ id: "spec-3" });
    mockGet.mockResolvedValueOnce({ data: [spec1, spec2, spec3] });

    const { result } = renderHook(() => useSpecsApi());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    mockDelete.mockRejectedValueOnce(new Error("Server Error"));
    await act(async () => {
      await result.current.deleteSpec("spec-1");
    });
    expect(result.current.specs.map((s) => s.id)).toEqual(["spec-1", "spec-2", "spec-3"]);

    mockDelete.mockRejectedValueOnce(new Error("Server Error"));
    await act(async () => {
      await result.current.deleteSpec("spec-2");
    });
    expect(result.current.specs.map((s) => s.id)).toEqual(["spec-1", "spec-2", "spec-3"]);
    expect(consoleSpy).toHaveBeenCalledTimes(2);
    consoleSpy.mockRestore();
  });

  it("URL-encodes spec IDs with reserved characters", async () => {
    const id = "spec/1?a=b#c";
    mockGet.mockResolvedValueOnce({ data: [makeSpec({ id })] });
    mockDelete.mockResolvedValueOnce({});

    const { result } = renderHook(() => useSpecsApi());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await result.current.deleteSpec(id);
    });

    expect(mockDelete).toHaveBeenCalledWith(`/api/gen/specs/${encodeURIComponent(id)}`);
  });

  it("handles a rejected deleteSpec after unmount without throwing", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockGet.mockResolvedValueOnce({ data: [makeSpec({ id: "spec-1" })] });
    let rejectDelete!: (err: unknown) => void;
    mockDelete.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectDelete = reject;
      })
    );

    const { result, unmount } = renderHook(() => useSpecsApi());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.deleteSpec("spec-1");
    });
    unmount();

    await act(async () => {
      rejectDelete(new Error("boom"));
      await pending;
    });
    consoleSpy.mockRestore();
  });
});

describe("useSpecsApi — refinement", () => {
  const sub = (type: string) => ({ root: "card", elements: { card: { type, props: {} } } });
  const diff = { parentId: null, path: "card", before: sub("Stack"), after: sub("Grid") };

  it("keeps a valid refinement and nulls a malformed one on fetch", async () => {
    mockGet.mockResolvedValue({
      data: [
        { ...makeSpec({ id: "ok" }), refinement: diff },
        { ...makeSpec({ id: "bad" }), refinement: { parentId: 1, path: "", before: 1, after: 2 } },
        makeSpec({ id: "legacy" }),
      ],
    });
    const { result } = renderHook(() => useSpecsApi());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    const byId = Object.fromEntries(result.current.specs.map((s) => [s.id, s]));
    expect(byId.ok!.refinement).toEqual(diff);
    expect(byId.bad!.refinement).toBeNull();
    expect(byId.legacy!.refinement).toBeUndefined();
  });

  it("sends the refinement on save and decodes the response", async () => {
    mockGet.mockResolvedValueOnce({ data: [] });
    mockPost.mockResolvedValueOnce({ data: { ...makeSpec({ id: "new" }), refinement: diff } });
    const { result } = renderHook(() => useSpecsApi());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    let created: StoredSpec | undefined;
    await act(async () => {
      created = await result.current.saveSpec({
        prompt: "grid",
        kind: "refine",
        spec: {},
        rawLines: [],
        refinement: diff,
      });
    });

    expect(mockPost).toHaveBeenCalledWith(
      "/api/gen/specs",
      expect.objectContaining({ refinement: diff })
    );
    expect(created!.refinement).toEqual(diff);
  });
});
