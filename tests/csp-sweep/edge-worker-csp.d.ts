declare module "@mbe/edge-worker/csp.js" {
  export function buildCspDirectives(
    nonce: string,
    options?: {
      auth0Origin?: string;
      sentryIngestOrigin?: string;
      kvPolicy?: Record<string, string>;
      extraConnectSrc?: string[];
    }
  ): string;
  export function injectNonceIntoHtml(html: string, nonce: string): string;
}
