export type AppId = "marketing" | "hospitality" | "rialto" | "gen";

export interface AppRemote {
  readonly id: AppId;
  /** Path the app is mounted under; marketing owns everything else. */
  readonly prefix: string;
  /** Document title on entering the app; the app may then set a page title. */
  readonly title: string;
  readonly entry: string;
  readonly stylesheet: string;
}

function remote(id: AppId, prefix: string, title: string): AppRemote {
  const at = (file: string) => `${prefix}/mfe/${file}`;
  return { id, prefix, title, entry: at("remoteEntry.js"), stylesheet: at("style.css") };
}

/** First match wins; marketing is last because its prefix matches every path. */
export const APPS: readonly AppRemote[] = [
  remote("hospitality", "/hospitality", "Hospitality — Matt Butler Engineering"),
  remote("rialto", "/rialto", "Rialto — Design System"),
  remote("gen", "/gen", "Gen | Matt Butler Engineering"),
  remote("marketing", "", "Matt Butler Engineering"),
];

export const NAV_REMOTE = {
  entry: "/_nav/mfe/remoteEntry.js",
  stylesheet: "/_nav/mfe/style.css",
} as const;

export function resolveApp(pathname: string): AppRemote {
  return APPS.find((a) => pathname === a.prefix || pathname.startsWith(`${a.prefix}/`))!;
}

export interface LinkInfo {
  readonly href: string;
  readonly target: string;
  readonly download: boolean;
}

export interface ClickInfo {
  readonly button: number;
  readonly defaultPrevented: boolean;
  /** Any of ctrl, meta, shift or alt. */
  readonly modified: boolean;
}

/** Served by something other than an app: the APIs, health checks and plain files. */
const NOT_A_PAGE = /^\/(api|public|health)(\/|$)|\.[a-z0-9]+$/i;

/** The path the shell should navigate to for this click, or null to leave it to the browser. */
export function linkTarget(link: LinkInfo, click: ClickInfo, origin: string): string | null {
  if (click.defaultPrevented || click.modified || click.button !== 0) return null;
  if (link.download || (link.target !== "" && link.target !== "_self")) return null;
  const url = new URL(link.href, origin);
  if (url.origin !== origin || NOT_A_PAGE.test(url.pathname)) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}
