import type { HostConfig } from "../lib/host-brand.js";

/**
 * Lets staff put the app on a Home Screen (ADR-102). Only signed-in pages render this: a guest who
 * saves a booking page must get that page back, not the staff app. React moves the links to <head>.
 */
export function InstallLinks({ host }: { readonly host: HostConfig }) {
  return (
    <>
      <link rel="manifest" href={`${host.basename}/${host.manifest}`} />
      <link rel="apple-touch-icon" href={`${host.basename}/icon-180.png`} />
    </>
  );
}
