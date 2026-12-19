const DEFAULT_QR_WIDTH = 240;
const QUIET_ZONE_MODULES = 2;

export interface QrSvgOptions {
  readonly width?: number;
  readonly margin?: number;
}

/**
 * Generates an ISO-18004 scannable SVG QR code for an `http:` or `https:` URL via
 * the existing lazy-loaded `qrcode` package (kept out of the initial entry chunk).
 */
export async function generateQrSvg(url: string, options: QrSvgOptions = {}): Promise<string> {
  const trimmed = url.trim();
  if (!trimmed) {
    throw new Error("QR code requires a non-empty URL.");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("QR code requires a valid http or https URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("QR code URL must use http or https protocol.");
  }
  const { default: QRCode } = await import("qrcode");
  return QRCode.toString(parsed.toString(), {
    type: "svg",
    width: options.width ?? DEFAULT_QR_WIDTH,
    margin: options.margin ?? QUIET_ZONE_MODULES,
  });
}

/** Encodes raw SVG markup as an `<img src>` data URI so callers never touch innerHTML. */
export function qrSvgToDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Triggers a browser download of an SVG string and revokes the Blob URL asynchronously. */
export function downloadQrSvg(svg: string, filename: string): void {
  const blobUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  const anchor = document.createElement("a");
  anchor.href = blobUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 0);
  }
}
