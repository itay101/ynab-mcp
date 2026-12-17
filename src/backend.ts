/**
 * Which budgeting service this server talks to.
 *
 * - `ynab` (the default): YNAB's OAuth and REST API, reads and writes.
 * - `budget-app`: the budget app's YNAB-shaped REST API behind its Supabase
 *   OAuth server. That API is read-only for now, and it has no payee
 *   locations, so those tools are left out.
 *
 * Every URL and credential comes from the environment, so nothing about a
 * particular deployment is kept in this repository.
 */

export interface UpstreamOAuthConfig {
  /** Shown in logs and error messages. */
  name: string;
  authorizeUrl: string;
  tokenUrl: string;
  /** A cheap authenticated GET used to check an access token. */
  userUrl: string;
  clientId: string;
  clientSecret: string;
  /** Supabase's OAuth 2.1 server requires PKCE from every client; YNAB doesn't take it. */
  usePkce: boolean;
  /** Space-separated scopes to ask for, if the upstream needs any. */
  scope?: string;
  /** Used when the token response has no expires_in. */
  defaultExpiresIn: number;
}

export interface Capabilities {
  /** Tools that create, change or delete data. */
  writes: boolean;
  /** list_payee_locations and get_payee_location. */
  payeeLocations: boolean;
}

export interface Backend {
  id: "ynab" | "budget-app";
  /** Base URL the ynab SDK sends API requests to; undefined keeps the SDK's own. */
  apiBaseUrl?: string;
  /** Present in HTTP mode, where this server is an OAuth proxy. */
  oauth?: UpstreamOAuthConfig;
  capabilities: Capabilities;
  resourceName: string;
}

type Env = Record<string, string | undefined>;

function required(env: Env, names: string[]): string[] {
  return names.filter((name) => !env[name]);
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/**
 * Reads the backend from the environment. `httpMode` decides whether OAuth
 * credentials are needed. Throws with the names of any missing variables.
 */
export function loadBackend(env: Env, httpMode: boolean): Backend {
  const id = env.BACKEND ?? "ynab";

  if (id === "ynab") {
    if (!httpMode) {
      return {
        id,
        capabilities: { writes: true, payeeLocations: true },
        resourceName: "YNAB MCP Server",
      };
    }
    const missing = required(env, ["YNAB_CLIENT_ID", "YNAB_CLIENT_SECRET"]);
    if (missing.length) throw new Error(`Missing environment variables: ${missing.join(", ")}`);
    return {
      id,
      oauth: {
        name: "YNAB",
        authorizeUrl: "https://app.ynab.com/oauth/authorize",
        tokenUrl: "https://api.youneedabudget.com/oauth/token",
        userUrl: "https://api.youneedabudget.com/v1/user",
        clientId: env.YNAB_CLIENT_ID!,
        clientSecret: env.YNAB_CLIENT_SECRET!,
        usePkce: false,
        defaultExpiresIn: 7200,
      },
      capabilities: { writes: true, payeeLocations: true },
      resourceName: "YNAB MCP Server",
    };
  }

  if (id === "budget-app") {
    if (!httpMode) {
      throw new Error(
        "BACKEND=budget-app works in HTTP mode only: the budget app signs in with OAuth and has no personal access tokens."
      );
    }
    const missing = required(env, [
      "BUDGET_APP_API_URL",
      "BUDGET_APP_SUPABASE_URL",
      "BUDGET_APP_CLIENT_ID",
      "BUDGET_APP_CLIENT_SECRET",
    ]);
    if (missing.length) throw new Error(`Missing environment variables: ${missing.join(", ")}`);
    const apiBaseUrl = trimSlash(env.BUDGET_APP_API_URL!);
    const authBase = `${trimSlash(env.BUDGET_APP_SUPABASE_URL!)}/auth/v1/oauth`;
    return {
      id,
      apiBaseUrl,
      oauth: {
        name: "Budget app",
        authorizeUrl: `${authBase}/authorize`,
        tokenUrl: `${authBase}/token`,
        userUrl: `${apiBaseUrl}/user`,
        clientId: env.BUDGET_APP_CLIENT_ID!,
        clientSecret: env.BUDGET_APP_CLIENT_SECRET!,
        usePkce: true,
        scope: "openid email",
        defaultExpiresIn: 3600,
      },
      capabilities: { writes: false, payeeLocations: false },
      resourceName: "Budget App MCP Server",
    };
  }

  throw new Error(`Unknown BACKEND "${id}": use "ynab" or "budget-app".`);
}
