import { useLayoutEffect, useRef, useState } from "react";
import { GlobalNav, type GlobalNavProps } from "@mattbutlerengineering/rialto";
import type { NavClaim } from "./host.js";

export type { NavClaim, NavHost, AppModule, NavModule } from "./host.js";

/**
 * The top navigation. On a standalone page it is the bundled `GlobalNav`. Inside
 * the shell it is an empty slot the shell moves the shared navigation into, so
 * the navigation stays mounted while apps come and go. If the shell could not
 * load the navigation remote, the bundled one renders instead.
 */
export function SiteNav(props: GlobalNavProps) {
  const slot = useRef<HTMLDivElement>(null);
  const claim = useRef<NavClaim | null>(null);
  const latest = useRef(props);
  const [bundled, setBundled] = useState(() => !window.__mbeHost);

  useLayoutEffect(() => {
    latest.current = props;
    claim.current?.update(props);
  });

  useLayoutEffect(() => {
    if (bundled || !slot.current) return;
    claim.current = window.__mbeHost?.claimNav(slot.current, latest.current) ?? null;
    if (!claim.current) setBundled(true);
    return () => {
      claim.current?.release();
      claim.current = null;
    };
  }, [bundled]);

  if (bundled) return <GlobalNav {...props} />;
  return <div ref={slot} style={{ display: "contents" }} />;
}
