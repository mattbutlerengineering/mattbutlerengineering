interface ServiceWorkerRegistrar {
  register(script: string, options: { scope: string }): Promise<unknown>;
}

/**
 * Registers the marketing site's service worker (sw.js, written by
 * vite-plugin-pwa). vite-plugin-pwa's own injected registerSW.js has no
 * rejection handler, so a failed fetch of sw.js surfaced as an unhandled
 * rejection in Sentry. The site works without the worker, so a failure is
 * dropped here on purpose. Resolves true only when the worker registered.
 */
export async function registerServiceWorker(
  container: ServiceWorkerRegistrar | undefined = typeof navigator === "undefined"
    ? undefined
    : navigator.serviceWorker
): Promise<boolean> {
  if (!container) return false;
  try {
    await container.register("/sw.js", { scope: "/" });
    return true;
  } catch {
    // Offline caching is an enhancement; nothing to report or retry.
    return false;
  }
}
