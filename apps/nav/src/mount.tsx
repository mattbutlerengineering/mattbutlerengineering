import "@mattbutlerengineering/rialto/styles";
import { createRoot } from "react-dom/client";
import type { NavModule } from "@mbe/mfe/react";
import { HostedNav } from "./HostedNav.js";

/** The navigation remote's `./mount` export. */
export const mount: NavModule["mount"] = (element) => {
  const root = createRoot(element);
  return { render: (props) => root.render(<HostedNav {...props} />) };
};
