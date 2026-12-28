# Who can connect, and the consent page

Two checks stand between a new MCP client and the upstream's tokens
(YNAB or the budget app).

## Allowed redirect URIs

A client registers itself at `/register` with the redirect URIs it wants
codes sent to. Registration is refused (`invalid_client_metadata`) unless
every URI is allowed:

- By default, only Claude's connector callback:
  `https://claude.ai/api/mcp/auth_callback` and
  `https://claude.com/api/mcp/auth_callback`.
- `ALLOWED_REDIRECT_URIS` (comma-separated, exact match) replaces that list.
  Keep Claude's callback in it if you set it.
- `ALLOW_LOOPBACK_REDIRECTS=true` also allows `http://localhost` and
  `http://127.0.0.1` on any port, for local apps such as Claude Code.

A refused registration is logged with the redirect host only.

## Consent page

`/authorize` no longer sends the browser straight to the upstream. It shows a
page naming the app and the host it returns to, with Allow and Deny:

- **Allow** posts to `/oauth/consent`, which then sends the browser to the
  upstream's sign-in as before.
- **Deny** sends the browser back to the app with `error=access_denied`.

Each page is good for one answer within 10 minutes. The page can't be shown
inside a frame (`X-Frame-Options: DENY`, `frame-ancestors 'none'`) and isn't
cached.

Client registrations live in memory, so a restart clears them; Claude
registers again on its next sign-in.
