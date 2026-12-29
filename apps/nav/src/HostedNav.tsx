import { GlobalNav, RialtoProvider, type GlobalNavProps } from "@mattbutlerengineering/rialto";
import { globalNavProps } from "@mbe/site-nav";

/**
 * The one `GlobalNav` every hosted app shows. The menu is built here, not by the
 * app, so a menu change ships by deploying this remote alone. The app still owns
 * what only it knows: which app it is, its path, labels, theme and menu state.
 */
export function HostedNav({ currentPath = "/", labels, theme, ...props }: GlobalNavProps) {
  return (
    <RialtoProvider theme={theme ?? "system"}>
      <GlobalNav {...props} theme={theme} {...globalNavProps(currentPath, labels)} />
    </RialtoProvider>
  );
}
