// REQ: trumpet_preview - the client works under any path prefix: the page
// is served at "/" in production and at "/preview/" in a Trumpet preview.
// Every server URL is built from the directory of the page itself, so the
// same bundle talks to the right server in both places.

// The page's directory without the trailing slash: "/" and "/index.html"
// give "", "/preview/" and "/preview/index.html" give "/preview".
export function appBase(pathname: string): string {
  return pathname.replace(/[^/]*$/, "").replace(/\/+$/, "");
}

const pagePath = (globalThis as { location?: { pathname?: string } }).location?.pathname;

// "" outside a browser (tests) and in production.
export const APP_BASE = typeof pagePath === "string" ? appBase(pagePath) : "";
