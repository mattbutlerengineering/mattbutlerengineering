import type { GlobalNavProps } from "@mattbutlerengineering/rialto";

export interface NavClaim {
  update(props: GlobalNavProps): void;
  release(): void;
}

/** What the shell puts on `window` for the apps it hosts. Absent on a standalone page. */
export interface NavHost {
  /** Moves the shared navigation into `slot`; null when the navigation remote did not load. */
  claimNav(slot: HTMLElement, props: GlobalNavProps): NavClaim | null;
}

/** An app remote's `./mount` export. */
export interface AppModule {
  mount(element: HTMLElement): () => void;
}

/** The navigation remote's `./mount` export. */
export interface NavModule {
  mount(element: HTMLElement): { render(props: GlobalNavProps): void };
}

declare global {
  interface Window {
    __mbeHost?: NavHost;
  }
}
