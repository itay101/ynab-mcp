# Using the budget app instead of YNAB

The server talks to YNAB unless `BACKEND` says otherwise. With
`BACKEND=budget-app` it talks to the budget app's REST API, which follows
YNAB's API, so every read tool works unchanged.

## How sign-in works

MCP clients still sign in to this server's own `/authorize` and `/token`.
This server sends the user on to the budget app's Supabase OAuth 2.1 server,
which shows the app's consent page (Read only or Read and write), and swaps
the code it gets back for the app's tokens. Supabase requires PKCE, so this
server makes its own code verifier for that step; it sends the client secret
in the request body (`client_secret_post`).

## What changes

- **Read-only.** The budget app's API serves reads only for now, so the tools
  that create, change or delete transactions, scheduled transactions and
  assigned amounts aren't offered at all. They come back when the API serves
  writes.
- **No payee locations.** The app doesn't keep them, so
  `list_payee_locations` and `get_payee_location` are left out.
- **HTTP only.** The app has no personal access tokens, so stdio mode stays
  YNAB-only.
- Access tokens last an hour (Supabase's default); MCP clients refresh them
  with the refresh token as before.

## Settings

| Variable | Value |
| --- | --- |
| `BACKEND` | `budget-app` |
| `BUDGET_APP_API_URL` | The app's address followed by `/api/v1` |
| `BUDGET_APP_SUPABASE_URL` | The Supabase project URL (`https://<ref>.supabase.co`) |
| `BUDGET_APP_CLIENT_ID` | The OAuth app's client ID from Supabase (Authentication, OAuth Apps) |
| `BUDGET_APP_CLIENT_SECRET` | That OAuth app's client secret |

The OAuth app in Supabase must list `<SERVER_URL>/oauth/callback` as its
redirect URI. `SERVER_URL` is needed as before. To go back to YNAB, unset
`BACKEND` (or set it to `ynab`).

MCP clients connected while the server talked to YNAB hold YNAB tokens. After
switching, they get a 401 and have to sign in again.
