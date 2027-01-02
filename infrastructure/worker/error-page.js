/**
 * The HTML the edge router serves when a static-site Worker fails (#12469).
 *
 * Self-contained on purpose: it renders when a site is down, so it loads no
 * asset and runs no script. Copy matches the SPA's paper-cut error pages.
 * Every static site maps unknown paths to its app shell, so 404s are the
 * apps' own pages and never reach this one.
 */

// Absolute: a host-routed site (eat-sheet.com) has no /status of its own.
const STATUS_URL = "https://mattbutlerengineering.com/status";

const EN = {
  slow: {
    title: "The kitchen is running behind.",
    message: "That took too long on our side. Give it a minute, then try again.",
  },
  broken: {
    title: "The kitchen dropped a plate.",
    message: "Something broke on our side. Try again for a fresh one.",
  },
  retry: "Try again",
  home: "Go to the homepage",
  status: "Check system status",
  requestId: "Request ID",
};

const COPY = {
  "en-US": EN,
  "en-GB": EN,
  "es-MX": {
    slow: {
      title: "La cocina va atrasada.",
      message: "Tardamos demasiado de nuestro lado. Espera un minuto y vuelve a intentarlo.",
    },
    broken: {
      title: "A la cocina se le cayó un plato.",
      message: "Algo se rompió de nuestro lado. Vuelve a intentarlo para servirte uno nuevo.",
    },
    retry: "Reintentar",
    home: "Ir a la página de inicio",
    status: "Ver el estado del sistema",
    requestId: "ID de solicitud",
  },
  "fr-CA": {
    slow: {
      title: "La cuisine a pris du retard.",
      message: "C'était trop long de notre côté. Attendez une minute, puis réessayez.",
    },
    broken: {
      title: "La cuisine a échappé une assiette.",
      message: "Quelque chose a brisé de notre côté. Réessayez pour en avoir une neuve.",
    },
    retry: "Réessayer",
    home: "Aller à la page d'accueil",
    status: "Vérifier l'état du système",
    requestId: "Identifiant de la requête",
  },
};

const BY_LANGUAGE = { en: "en-US", es: "es-MX", fr: "fr-CA" };

/** The supported locale the visitor weights highest; en-US when none match. */
function localeFor(acceptLanguage) {
  const preferred = (acceptLanguage ?? "")
    .split(",")
    .map((entry) => {
      const [tag, ...params] = entry.trim().toLowerCase().split(";");
      const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      return { tag: tag.trim(), weight: q ? Number(q.slice(2)) : 1 };
    })
    .filter(({ weight }) => weight > 0)
    .sort((a, b) => b.weight - a.weight)
    .map(({ tag }) => (tag === "en-gb" ? "en-GB" : BY_LANGUAGE[tag.split("-")[0]]))
    .find(Boolean);
  return preferred ?? "en-US";
}

const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** The request ID can come from the caller's x-request-id header. */
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ENTITIES[char]);
}

const STYLES = `
  :root { color-scheme: light dark; --page: #f1e9da; --paper: #fffaf0; --ink: #2b2118; --muted: #5c4f40; --link: #8a3b12; }
  @media (prefers-color-scheme: dark) {
    :root { --page: #15110d; --paper: #241d16; --ink: #f3ead9; --muted: #c9bba5; --link: #ffb38a; }
  }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { min-height: 100vh; display: grid; place-items: center; padding: 1.5rem; background: var(--page); color: var(--ink); font-family: system-ui, sans-serif; line-height: 1.6; }
  main { max-width: 32rem; padding: 2.5rem 2rem; background: var(--paper); border-radius: 0.25rem; box-shadow: 0.5rem 0.5rem 0 rgb(0 0 0 / 18%); text-align: center; }
  h1 { font-family: Georgia, serif; font-size: 1.75rem; line-height: 1.25; margin-bottom: 1rem; }
  p { margin-bottom: 1.25rem; }
  ul { display: flex; flex-wrap: wrap; justify-content: center; gap: 1.25rem; list-style: none; }
  a { color: var(--link); }
  small { display: block; margin-top: 1.5rem; color: var(--muted); overflow-wrap: anywhere; }
`;

/**
 * @param {number} statusCode
 * @param {string} requestId Shown so a visitor can quote it.
 * @param {string | null} [acceptLanguage] The request's Accept-Language header.
 * @param {string} [nonce] Per-request CSP nonce for the inline style element.
 *   The branded error page is not rewritten by HTMLRewriter, so the nonce is
 *   written here (#15758).
 * @returns {string} A complete HTML document.
 */
function renderErrorPage(statusCode, requestId, acceptLanguage, nonce = "") {
  const locale = localeFor(acceptLanguage);
  const copy = COPY[locale];
  const kind = statusCode === 504 ? copy.slow : copy.broken;
  const title = escapeHtml(kind.title);
  const message = escapeHtml(kind.message);
  const nonceAttr = nonce ? ` nonce="${escapeHtml(nonce)}"` : "";
  return `<!DOCTYPE html>
<html lang="${locale}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title} - Matt Butler Engineering</title>
  <style${nonceAttr}>${STYLES}</style>
</head>
<body>
  <main>
    <h1 tabindex="-1" autofocus>${title}</h1>
    <p>${message}</p>
    <ul>
      <li><a href="">${escapeHtml(copy.retry)}</a></li>
      <li><a href="/">${escapeHtml(copy.home)}</a></li>
      <li><a href="${STATUS_URL}">${escapeHtml(copy.status)}</a></li>
    </ul>
    <small>${escapeHtml(copy.requestId)}: ${escapeHtml(requestId)}</small>
  </main>
</body>
</html>`;
}

export { renderErrorPage };
