/**
 * Who may sign in through this server, and the page that asks before they do.
 *
 * Two checks stand between a new MCP client and the upstream's tokens:
 *
 * 1. Registration: a client may register only redirect URIs on the allowlist,
 *    so an app that someone else runs can't have the upstream's tokens sent
 *    to its own address.
 * 2. Consent: every sign-in first shows a page naming the app and where it
 *    sends the person back, with Allow and Deny. Nothing goes to the upstream
 *    until Allow is pressed.
 */

/** Claude's connector callback, on both of its hosts. */
export const DEFAULT_ALLOWED_REDIRECT_URIS = [
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
];

export interface RedirectPolicy {
  /** Exact redirect URIs that may be registered. */
  allowed: string[];
  /** Also allow http://localhost and http://127.0.0.1 on any port and path. */
  allowLoopback: boolean;
}

type Env = Record<string, string | undefined>;

/**
 * Reads the policy from the environment:
 * - `ALLOWED_REDIRECT_URIS`: comma-separated exact URIs; replaces the default
 *   list (Claude's callback) when set.
 * - `ALLOW_LOOPBACK_REDIRECTS=true`: also allow local apps such as Claude Code.
 */
export function loadRedirectPolicy(env: Env): RedirectPolicy {
  const raw = env.ALLOWED_REDIRECT_URIS?.trim();
  const allowed = raw
    ? raw.split(",").map((uri) => uri.trim()).filter(Boolean)
    : [...DEFAULT_ALLOWED_REDIRECT_URIS];
  return { allowed, allowLoopback: env.ALLOW_LOOPBACK_REDIRECTS === "true" };
}

function isLoopback(uri: URL): boolean {
  return uri.protocol === "http:" && (uri.hostname === "localhost" || uri.hostname === "127.0.0.1");
}

export function isRedirectAllowed(redirectUri: string, policy: RedirectPolicy): boolean {
  if (policy.allowed.includes(redirectUri)) return true;
  if (!policy.allowLoopback) return false;
  try {
    return isLoopback(new URL(redirectUri));
  } catch {
    return false;
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface ConsentPageInput {
  consentId: string;
  clientName?: string;
  redirectUri: string;
  upstreamName: string;
}

/** Headers for the consent page: never framed, cached or leaked in a Referer. */
export const CONSENT_PAGE_HEADERS: Record<string, string> = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

export function renderConsentPage(input: ConsentPageInput): string {
  const app = escapeHtml(input.clientName?.trim() || "An unnamed app");
  const host = escapeHtml(new URL(input.redirectUri).host);
  const upstream = escapeHtml(input.upstreamName);
  const consentId = escapeHtml(input.consentId);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Allow access to your ${upstream} data?</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 28rem; margin: 3rem auto; padding: 0 1rem; color: #1f2933; }
  h1 { font-size: 1.25rem; }
  .who { background: #f3f5f7; border-radius: 8px; padding: 0.75rem 1rem; }
  .actions { display: flex; gap: 0.75rem; margin-top: 1.5rem; }
  button { font: inherit; padding: 0.6rem 1.2rem; border-radius: 6px; border: 1px solid #9aa5b1; background: #fff; cursor: pointer; }
  button[value="allow"] { background: #0f766e; border-color: #0f766e; color: #fff; }
</style>
</head>
<body>
<h1>Allow access to your ${upstream} data?</h1>
<div class="who">
  <p><strong>${app}</strong> wants to use your ${upstream} data through this MCP server.</p>
  <p>After you sign in, you go back to <strong>${host}</strong>.</p>
</div>
<p>Only press Allow if you started connecting this app yourself just now.</p>
<form method="post" action="/oauth/consent">
  <input type="hidden" name="consent_id" value="${consentId}">
  <div class="actions">
    <button type="submit" name="decision" value="allow">Allow</button>
    <button type="submit" name="decision" value="deny">Deny</button>
  </div>
</form>
</body>
</html>`;
}
