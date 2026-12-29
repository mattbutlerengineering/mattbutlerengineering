/**
 * The microfrontend shell switch (ADR-084). A document request from a visitor in
 * shell mode gets the app's own HTML, so titles, social previews and status are
 * unchanged, with the app's code and body replaced by the shell's.
 */
const COOKIE = "mbe-shell";
const COOKIE_DAYS = 30;

function cookieValue(request) {
  const match = (request.headers.get("Cookie") ?? "").match(/(?:^|;\s*)mbe-shell=(on|off)(?=;|$)/);
  return match?.[1];
}

/**
 * Whether this request should be answered with the shell. `env.SHELL_MODE` is
 * the Owner's switch: "off" disables it, "on" makes it the default, unset leaves
 * it to the visitor's cookie.
 */
export function shellModeFor(request, env) {
  if (env.SHELL_MODE === "off") return false;
  if (request.method !== "GET") return false;
  if (!(request.headers.get("Accept") ?? "").includes("text/html")) return false;
  const chosen = cookieValue(request);
  return env.SHELL_MODE === "on" ? chosen !== "off" : chosen === "on";
}

/** `?mbe-shell=on|off` stores the choice and drops the parameter; otherwise null. */
export function shellToggleResponse(url) {
  const value = url.searchParams.get(COOKIE);
  if (value !== "on" && value !== "off") return null;
  const rest = new URLSearchParams(url.searchParams);
  rest.delete(COOKIE);
  const query = rest.size ? `?${rest}` : "";
  return new Response(null, {
    status: 302,
    headers: {
      // One leading slash only: `//host` in a Location header leaves the site.
      Location: `${url.pathname.replace(/^[/\\]+/, "/")}${query}`,
      "Set-Cookie": `${COOKIE}=${value}; Path=/; Max-Age=${COOKIE_DAYS * 86400}; SameSite=Lax; Secure`,
      "Cache-Control": "no-store",
    },
  });
}

/** Tags that load an app's own code: its module scripts, preloads and same-origin styles. */
const APP_CODE =
  /<script\b[^>]*\btype="module"[^>]*>[\s\S]*?<\/script\b[^>]*>|<link\b(?=[^>]*\brel="(?:modulepreload|stylesheet)")(?=[^>]*\bhref="\/)[^>]*>/gi;
const SHELL_HEAD_TAGS =
  /<script\b[^>]*>[\s\S]*?<\/script\b[^>]*>|<link\b[^>]*\brel="(?:modulepreload|stylesheet)"[^>]*>/gi;
// Anchored after </head> so "<body" written in a head comment is not taken for it.
const BODY = /(?<=<\/head>[\s\S]*?)<body\b[^>]*>[\s\S]*<\/body>/i;

/** Repeats until nothing matches, so removing one tag cannot leave another behind. */
function withoutAppCode(html) {
  let before;
  let after = html;
  do {
    before = after;
    after = before.replace(APP_CODE, "");
  } while (after !== before);
  return after;
}

export function composeShellDocument(appHtml, shellHtml) {
  const body = shellHtml.match(BODY)?.[0];
  const head = shellHtml.split("</head>")[0];
  if (!body?.includes('id="mbe-app"')) return null;
  // The app page already carries the shared font swap; the shell's copy is for its own standalone page.
  const tags = (head.match(SHELL_HEAD_TAGS) ?? [])
    .filter((tag) => !tag.includes("data-font-stylesheet"))
    .join("\n");
  // Function replacements: page text may contain `$`, which a string would expand.
  return withoutAppCode(appHtml)
    .replace("</head>", () => `${tags}\n</head>`)
    .replace(BODY, () => body);
}

/** The shell version of `response`, or `response` itself if the shell is unreachable. */
export async function applyShell(response, env) {
  if (!env.SHELL || !(response.headers.get("Content-Type") ?? "").includes("text/html")) {
    return response;
  }
  const appHtml = await response.text();
  const rebuild = (body) =>
    new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  try {
    const shell = await env.SHELL.fetch(
      new Request("https://mattbutlerengineering-shell.workers.dev/")
    );
    const composed = shell.ok ? composeShellDocument(appHtml, await shell.text()) : null;
    return rebuild(composed ?? appHtml);
  } catch (error) {
    console.error("Shell unavailable:", error.message);
    return rebuild(appHtml);
  }
}
