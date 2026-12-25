import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findSourceMaps, uploadAndDeleteSourcemaps } from "../upload-sentry-sourcemaps.mjs";

const VALID_ENV = {
  SENTRY_AUTH_TOKEN: "tok_test_value",
  SENTRY_ORG: "my-org",
  SENTRY_PROJECT: "my-project",
};

describe("uploadAndDeleteSourcemaps", () => {
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "upload-sentry-sourcemaps-"));
    mkdirSync(join(dir, "assets"), { recursive: true });
    writeFileSync(join(dir, "assets", "app.js"), "console.log(1);");
    writeFileSync(join(dir, "assets", "app.js.map"), "{}");
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("finds all .map files recursively", () => {
    expect(findSourceMaps(dir)).toEqual([join(dir, "assets", "app.js.map")]);
  });

  it("fails closed when any required SENTRY_* env var is missing without echoing values", async () => {
    const createSentrySDK = vi.fn();
    await expect(
      uploadAndDeleteSourcemaps(
        dir,
        { SENTRY_AUTH_TOKEN: "secret_never_echo", SENTRY_ORG: "org" },
        { createSentrySDK }
      )
    ).rejects.toThrow("Missing required Sentry upload env var(s): SENTRY_PROJECT");
    expect(createSentrySDK).not.toHaveBeenCalled();
  });

  it("fails closed when distDir has no .map files", async () => {
    rmSync(join(dir, "assets", "app.js.map"));
    const createSentrySDK = vi.fn();
    await expect(uploadAndDeleteSourcemaps(dir, VALID_ENV, { createSentrySDK })).rejects.toThrow(
      "No source map (*.map) files found"
    );
    expect(createSentrySDK).not.toHaveBeenCalled();
  });

  it("uploads with noRewrite: true and deletes maps only after upload succeeds", async () => {
    const upload = vi.fn().mockResolvedValue({ filesUploaded: 1 });
    const createSentrySDK = vi.fn().mockReturnValue({ sourcemap: { upload } });
    const deleted = [];

    const result = await uploadAndDeleteSourcemaps(dir, VALID_ENV, {
      createSentrySDK,
      removeFile: (p) => deleted.push(p),
    });

    expect(createSentrySDK).toHaveBeenCalledWith({
      token: "tok_test_value",
      org: "my-org",
      project: "my-project",
    });
    expect(upload).toHaveBeenCalledWith({
      directory: dir,
      allowEmpty: false,
      noRewrite: true,
    });
    expect(deleted).toEqual([join(dir, "assets", "app.js.map")]);
    expect(result).toEqual({ uploaded: 1, deleted: 1 });
  });

  it("leaves .map files intact when upload throws", async () => {
    const upload = vi.fn().mockRejectedValue(new Error("403 Forbidden"));
    const createSentrySDK = vi.fn().mockReturnValue({ sourcemap: { upload } });
    const removeFile = vi.fn();

    await expect(
      uploadAndDeleteSourcemaps(dir, VALID_ENV, { createSentrySDK, removeFile })
    ).rejects.toThrow("403 Forbidden");
    expect(removeFile).not.toHaveBeenCalled();
  });

  it("leaves .map files intact when Sentry reports 0 uploaded files", async () => {
    const upload = vi.fn().mockResolvedValue({ filesUploaded: 0 });
    const createSentrySDK = vi.fn().mockReturnValue({ sourcemap: { upload } });
    const removeFile = vi.fn();

    await expect(
      uploadAndDeleteSourcemaps(dir, VALID_ENV, { createSentrySDK, removeFile })
    ).rejects.toThrow("0 source map files uploaded");
    expect(removeFile).not.toHaveBeenCalled();
  });
});
