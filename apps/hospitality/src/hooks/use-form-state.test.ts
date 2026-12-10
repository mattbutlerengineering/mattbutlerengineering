import { describe, it, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { z } from "zod";
import { ApiClientError } from "@mbe/api-client";
import { useFormState } from "./use-form-state.js";
import { ERROR_COPY } from "../lib/describe-api-error.js";

const guestSchema = z.object({
  name: z.string().min(1, "Name is required"),
  email: z.string().email("Invalid email").or(z.literal("")),
});

type GuestForm = z.infer<typeof guestSchema>;

const INITIAL: GuestForm = { name: "", email: "" };

describe("useFormState - submit success", () => {
  it("starts in idle state", () => {
    const { result } = renderHook(() =>
      useFormState(INITIAL, vi.fn().mockResolvedValue(undefined), guestSchema)
    );
    expect(result.current.isPending).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("sets isPending during submit", async () => {
    let resolve!: () => void;
    const onSubmit = vi.fn(
      () =>
        new Promise<void>((r) => {
          resolve = r;
        })
    );
    const { result } = renderHook(() =>
      useFormState({ name: "Alice", email: "" }, onSubmit, guestSchema)
    );

    act(() => {
      result.current.handleSubmit();
    });
    expect(result.current.isPending).toBe(true);
    await act(async () => {
      resolve();
    });
    expect(result.current.isPending).toBe(false);
  });

  it("calls onSubmit with current field values on success", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() =>
      useFormState({ name: "Alice", email: "" }, onSubmit, guestSchema)
    );

    await act(async () => {
      await result.current.handleSubmit();
    });

    expect(onSubmit).toHaveBeenCalledWith({ name: "Alice", email: "" });
  });

  it("clears error on successful submit", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() =>
      useFormState({ name: "Alice", email: "" }, onSubmit, guestSchema)
    );

    await act(async () => {
      await result.current.handleSubmit();
    });

    expect(result.current.error).toBeNull();
  });

  it("ignores handleSubmit if already pending", async () => {
    let resolve!: () => void;
    const onSubmit = vi.fn(
      () =>
        new Promise<void>((r) => {
          resolve = r;
        })
    );
    const { result } = renderHook(() =>
      useFormState({ name: "Alice", email: "" }, onSubmit, guestSchema)
    );

    act(() => {
      result.current.handleSubmit();
    });
    expect(result.current.isPending).toBe(true);

    await act(async () => {
      await result.current.handleSubmit();
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolve();
    });
  });
});

describe("useFormState - submit failure", () => {
  it("sets error when onSubmit rejects", async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error("Server error"));
    const { result } = renderHook(() =>
      useFormState({ name: "Alice", email: "" }, onSubmit, guestSchema)
    );

    await act(async () => {
      await result.current.handleSubmit();
    });

    // A plain Error is the `unknown` row — the house sentence, never the debug message.
    expect(result.current.error).toBe(ERROR_COPY.unknown.detail);
    expect(result.current.isPending).toBe(false);
  });

  it("shows the house serverError sentence, never the raw message, on a 500", async () => {
    const onSubmit = vi.fn().mockRejectedValue(
      new ApiClientError(
        {
          type: "about:blank",
          title: "Internal Server Error",
          status: 500,
          detail: "Internal Server Error",
        },
        "PATCH",
        "/guests/123"
      )
    );
    const { result } = renderHook(() =>
      useFormState({ name: "Alice", email: "" }, onSubmit, guestSchema)
    );

    await act(async () => {
      await result.current.handleSubmit();
    });

    expect(result.current.error).toBe(ERROR_COPY.serverError.detail);
    expect(result.current.error).not.toContain("failed: 500");
  });

  it("uses fallback message when error has no message", async () => {
    const onSubmit = vi.fn().mockRejectedValue("oops");
    const { result } = renderHook(() =>
      useFormState({ name: "Alice", email: "" }, onSubmit, guestSchema)
    );

    await act(async () => {
      await result.current.handleSubmit();
    });

    expect(result.current.error).toBe(ERROR_COPY.unknown.detail);
  });

  it("uses problemDetails.detail (not debug message) when error is ApiClientError", async () => {
    const apiError = new ApiClientError(
      {
        type: "about:blank",
        title: "Unprocessable Entity",
        status: 422,
        detail: "Name is required",
      },
      "PATCH",
      "/guests/123"
    );
    const onSubmit = vi.fn().mockRejectedValue(apiError);
    const { result } = renderHook(() =>
      useFormState({ name: "Alice", email: "" }, onSubmit, guestSchema)
    );

    await act(async () => {
      await result.current.handleSubmit();
    });

    // Should show the clean detail, not the debug string like "PATCH /guests/123 failed: 422 ..."
    expect(result.current.error).toBe("Name is required");
    expect(result.current.error).not.toContain("PATCH /guests/123 failed");
  });
});

describe("useFormState - validation failure", () => {
  it("does not call onSubmit when schema rejects", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    // name is empty — fails min(1)
    const { result } = renderHook(() =>
      useFormState({ name: "", email: "" }, onSubmit, guestSchema)
    );

    await act(async () => {
      await result.current.handleSubmit();
    });

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("routes a schema rejection to fieldErrors, not the banner, when the issue has a field path", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() =>
      useFormState({ name: "", email: "" }, onSubmit, guestSchema)
    );

    await act(async () => {
      await result.current.handleSubmit();
    });

    expect(result.current.fieldErrors.name).toBe("Name is required");
    expect(result.current.error).toBeNull();
  });

  it("does not call onSubmit when email format is invalid", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() =>
      useFormState({ name: "Alice", email: "not-valid" }, onSubmit, guestSchema)
    );

    await act(async () => {
      await result.current.handleSubmit();
    });

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("keys a validation failure's message to its field in fieldErrors", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() =>
      useFormState({ name: "Alice", email: "not-valid" }, onSubmit, guestSchema)
    );

    await act(async () => {
      await result.current.handleSubmit();
    });

    expect(result.current.fieldErrors.email).toBe("Invalid email");
    expect(result.current.fieldErrors.name).toBeUndefined();
  });

  it("clears fieldErrors once the fields pass validation", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() =>
      useFormState({ name: "", email: "not-valid" }, onSubmit, guestSchema)
    );

    await act(async () => {
      await result.current.handleSubmit();
    });
    expect(result.current.fieldErrors.name).toBeDefined();

    act(() => {
      result.current.setField("name", "Alice");
      result.current.setField("email", "");
    });
    await act(async () => {
      await result.current.handleSubmit();
    });

    expect(result.current.fieldErrors).toEqual({});
  });
});

describe("useFormState - field updates and dirty tracking", () => {
  it("updates a field via setField", () => {
    const { result } = renderHook(() => useFormState(INITIAL, vi.fn(), guestSchema));

    act(() => {
      result.current.setField("name", "Bob");
    });

    expect(result.current.fields.name).toBe("Bob");
  });

  it("is dirty when a field differs from initial", () => {
    const { result } = renderHook(() => useFormState(INITIAL, vi.fn(), guestSchema));

    act(() => {
      result.current.setField("name", "Bob");
    });

    expect(result.current.isDirty).toBe(true);
  });

  it("is not dirty when fields match initial", () => {
    const { result } = renderHook(() =>
      useFormState({ name: "Bob", email: "" }, vi.fn(), guestSchema)
    );
    expect(result.current.isDirty).toBe(false);
  });

  it("reset restores fields to initial and clears error", async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error("fail"));
    const { result } = renderHook(() =>
      useFormState({ name: "Alice", email: "" }, onSubmit, guestSchema)
    );

    // trigger error
    await act(async () => {
      await result.current.handleSubmit();
    });
    expect(result.current.error).not.toBeNull();

    // mutate a field
    act(() => {
      result.current.setField("name", "Changed");
    });

    // reset
    act(() => {
      result.current.reset();
    });

    expect(result.current.fields.name).toBe("Alice");
    expect(result.current.error).toBeNull();
    expect(result.current.isDirty).toBe(false);
  });
});
