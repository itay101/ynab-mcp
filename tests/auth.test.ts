import { describe, it, expect, vi } from "vitest";
import { createHash } from "node:crypto";
import { UpstreamOAuthProvider } from "../src/auth.js";
import type { UpstreamOAuthConfig } from "../src/backend.js";

const CLIENT_ID = "test-client-id";
const CLIENT_SECRET = "test-client-secret";
const SERVER_URL = "https://example.railway.app";
const CLAUDE_CALLBACK = "https://claude.ai/api/mcp/auth_callback";

const YNAB_UPSTREAM: UpstreamOAuthConfig = {
  name: "YNAB",
  authorizeUrl: "https://app.ynab.com/oauth/authorize",
  tokenUrl: "https://api.youneedabudget.com/oauth/token",
  userUrl: "https://api.youneedabudget.com/v1/user",
  clientId: CLIENT_ID,
  clientSecret: CLIENT_SECRET,
  usePkce: false,
  defaultExpiresIn: 7200,
};

const BUDGET_APP_UPSTREAM: UpstreamOAuthConfig = {
  name: "Budget app",
  authorizeUrl: "https://project.supabase.co/auth/v1/oauth/authorize",
  tokenUrl: "https://project.supabase.co/auth/v1/oauth/token",
  userUrl: "https://budget.example.com/api/v1/user",
  clientId: CLIENT_ID,
  clientSecret: CLIENT_SECRET,
  usePkce: true,
  scope: "openid email",
  defaultExpiresIn: 3600,
};

function makeProvider(upstream: UpstreamOAuthConfig = YNAB_UPSTREAM) {
  return new UpstreamOAuthProvider(upstream, SERVER_URL);
}

// Minimal OAuthClientInformationFull stub
const fakeClient = {
  client_id: CLIENT_ID,
  client_secret: CLIENT_SECRET,
  redirect_uris: ["http://localhost:3000/callback"],
};

/** A stand-in for express's Response that keeps the consent page's HTML. */
function consentRes() {
  const res = {
    html: "",
    headers: {} as Record<string, string>,
    statusCode: 0,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    set(headers: Record<string, string>) {
      Object.assign(res.headers, headers);
      return res;
    },
    send(body: string) {
      res.html = body;
      return res;
    },
  };
  return res;
}

function consentIdFrom(html: string): string {
  const match = html.match(/name="consent_id" value="([^"]+)"/);
  if (!match) throw new Error("no consent_id on the page");
  return match[1];
}

/** Runs authorize, presses Allow, and returns the upstream sign-in URL. */
async function authorizeAndAllow(
  provider: UpstreamOAuthProvider,
  params: { redirectUri: string; state?: string; codeChallenge: string }
): Promise<URL> {
  const res = consentRes();
  await provider.authorize(fakeClient as never, { ...params, scopes: [] }, res as never);
  return new URL(provider.handleConsent(consentIdFrom(res.html), "allow"));
}

describe("UpstreamOAuthProvider.clientsStore", () => {
  it("registerClient stores the client under a new client_id", async () => {
    const provider = makeProvider();
    const registered = await provider.clientsStore.registerClient!({
      redirect_uris: [CLAUDE_CALLBACK],
    } as Parameters<typeof provider.clientsStore.registerClient>[0]);

    expect(registered.client_id).toBeTruthy();
    expect(registered.client_id).not.toBe(CLIENT_ID);
    expect(registered.client_secret).toBeUndefined();
    expect(registered.redirect_uris).toContain(CLAUDE_CALLBACK);
  });

  it("getClient returns previously registered client", async () => {
    const provider = makeProvider();
    const registered = await provider.clientsStore.registerClient!({
      redirect_uris: [CLAUDE_CALLBACK],
    } as Parameters<typeof provider.clientsStore.registerClient>[0]);

    const found = await provider.clientsStore.getClient(registered.client_id);
    expect(found).toBeDefined();
    expect(found!.client_id).toBe(registered.client_id);
  });

  it("getClient returns undefined for unknown clientId", async () => {
    const provider = makeProvider();
    const found = await provider.clientsStore.getClient("unknown");
    expect(found).toBeUndefined();
  });
});

describe("UpstreamOAuthProvider.verifyAccessToken", () => {
  it("returns AuthInfo when YNAB responds 200", async () => {
    const provider = makeProvider();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));

    const info = await provider.verifyAccessToken("valid-token");
    expect(info.token).toBe("valid-token");
    expect(info.clientId).toBe(CLIENT_ID);
    expect(typeof info.expiresAt).toBe("number");
    vi.unstubAllGlobals();
  });

  it("throws when YNAB responds non-200", async () => {
    const provider = makeProvider();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 401 }));

    await expect(provider.verifyAccessToken("bad-token")).rejects.toThrow(
      "Invalid or expired YNAB token"
    );
    vi.unstubAllGlobals();
  });
});

describe("UpstreamOAuthProvider.handleCallback", () => {
  it("throws when state is unknown", async () => {
    const provider = makeProvider();
    await expect(provider.handleCallback("code", "unknown-state")).rejects.toThrow(
      "OAuth state not found or expired"
    );
  });

  it("exchanges code with YNAB and returns redirect URL", async () => {
    const provider = makeProvider();

    // Seed a pending auth: authorize, then Allow on the consent page
    const redirectedUrl = await authorizeAndAllow(provider, {
      redirectUri: "http://localhost:9999/cb",
      state: "client-state",
      codeChallenge: "abc123",
    });
    const serverState = redirectedUrl.searchParams.get("state")!;

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ access_token: "ynab-at", refresh_token: "ynab-rt" }),
      })
    );

    const redirectUrl = await provider.handleCallback("ynab-code", serverState);
    const parsed = new URL(redirectUrl);

    expect(parsed.origin + parsed.pathname).toBe("http://localhost:9999/cb");
    expect(parsed.searchParams.get("state")).toBe("client-state");
    expect(parsed.searchParams.get("code")).toBeTruthy(); // our_code UUID
    vi.unstubAllGlobals();
  });
});

describe("UpstreamOAuthProvider.challengeForAuthorizationCode + exchangeAuthorizationCode", () => {
  async function setupPendingCode(provider: UpstreamOAuthProvider): Promise<string> {
    const redirectedUrl = await authorizeAndAllow(provider, {
      redirectUri: "http://localhost:9999/cb",
      codeChallenge: "challenge-xyz",
    });
    const serverState = redirectedUrl.searchParams.get("state")!;

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ access_token: "ynab-at", refresh_token: "ynab-rt" }),
      })
    );
    const redirectUrl = await provider.handleCallback("code", serverState);
    vi.unstubAllGlobals();
    return new URL(redirectUrl).searchParams.get("code")!;
  }

  it("challengeForAuthorizationCode returns stored challenge", async () => {
    const provider = makeProvider();
    const ourCode = await setupPendingCode(provider);
    const challenge = await provider.challengeForAuthorizationCode(fakeClient as never, ourCode);
    expect(challenge).toBe("challenge-xyz");
  });

  it("challengeForAuthorizationCode throws for unknown code", async () => {
    const provider = makeProvider();
    await expect(
      provider.challengeForAuthorizationCode(fakeClient as never, "unknown-code")
    ).rejects.toThrow("Authorization code not found or expired");
  });

  it("exchangeAuthorizationCode returns YNAB tokens and deletes code", async () => {
    const provider = makeProvider();
    const ourCode = await setupPendingCode(provider);
    const tokens = await provider.exchangeAuthorizationCode(fakeClient as never, ourCode);

    expect(tokens.access_token).toBe("ynab-at");
    expect(tokens.refresh_token).toBe("ynab-rt");
    expect(tokens.token_type).toBe("bearer");

    // Code should be consumed — second call must throw
    await expect(
      provider.exchangeAuthorizationCode(fakeClient as never, ourCode)
    ).rejects.toThrow("Authorization code not found or expired");
  });
});

describe("UpstreamOAuthProvider.exchangeRefreshToken", () => {
  it("proxies to YNAB token endpoint and returns new tokens", async () => {
    const provider = makeProvider();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ access_token: "new-at", refresh_token: "new-rt" }),
      })
    );

    const tokens = await provider.exchangeRefreshToken(fakeClient as never, "old-rt");
    expect(tokens.access_token).toBe("new-at");
    expect(tokens.refresh_token).toBe("new-rt");
    vi.unstubAllGlobals();
  });

  it("throws when YNAB token refresh fails", async () => {
    const provider = makeProvider();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 400 }));

    await expect(provider.exchangeRefreshToken(fakeClient as never, "bad-rt")).rejects.toThrow(
      "YNAB token refresh failed: 400"
    );
    vi.unstubAllGlobals();
  });
});

describe("UpstreamOAuthProvider with a PKCE upstream (budget app)", () => {
  async function startAuthorize(provider: UpstreamOAuthProvider): Promise<URL> {
    return authorizeAndAllow(provider, {
      redirectUri: "http://localhost:9999/cb",
      state: "client-state",
      codeChallenge: "client-challenge",
    });
  }

  it("sends the user to the upstream authorize URL with its own S256 challenge and scope", async () => {
    const provider = makeProvider(BUDGET_APP_UPSTREAM);
    const url = await startAuthorize(provider);

    expect(url.origin + url.pathname).toBe(BUDGET_APP_UPSTREAM.authorizeUrl);
    expect(url.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(url.searchParams.get("redirect_uri")).toBe(`${SERVER_URL}/oauth/callback`);
    expect(url.searchParams.get("scope")).toBe("openid email");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // The upstream challenge is ours, not the MCP client's.
    expect(url.searchParams.get("code_challenge")).not.toBe("client-challenge");
  });

  it("sends the matching code_verifier and the client secret in the token request body", async () => {
    const provider = makeProvider(BUDGET_APP_UPSTREAM);
    const url = await startAuthorize(provider);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ access_token: "app-at", refresh_token: "app-rt", expires_in: 1800 }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await provider.handleCallback("app-code", url.searchParams.get("state")!);

    const [tokenUrl, init] = fetchMock.mock.calls[0];
    expect(tokenUrl).toBe(BUDGET_APP_UPSTREAM.tokenUrl);
    const body = new URLSearchParams(init.body as string);
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("code")).toBe("app-code");
    expect(body.get("client_id")).toBe(CLIENT_ID);
    expect(body.get("client_secret")).toBe(CLIENT_SECRET);
    const verifier = body.get("code_verifier")!;
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(
      url.searchParams.get("code_challenge")
    );
    vi.unstubAllGlobals();
  });

  it("passes the upstream's expires_in on to the MCP client", async () => {
    const provider = makeProvider(BUDGET_APP_UPSTREAM);
    const url = await startAuthorize(provider);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ access_token: "app-at", refresh_token: "app-rt", expires_in: 1800 }),
      })
    );
    const redirect = await provider.handleCallback("app-code", url.searchParams.get("state")!);
    vi.unstubAllGlobals();

    const ourCode = new URL(redirect).searchParams.get("code")!;
    const tokens = await provider.exchangeAuthorizationCode(fakeClient as never, ourCode);
    expect(tokens.access_token).toBe("app-at");
    expect(tokens.expires_in).toBe(1800);
  });

  it("checks tokens against the budget app's /user endpoint", async () => {
    const provider = makeProvider(BUDGET_APP_UPSTREAM);
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 401 });
    vi.stubGlobal("fetch", fetchMock);

    await expect(provider.verifyAccessToken("bad")).rejects.toThrow(
      "Invalid or expired Budget app token"
    );
    expect(fetchMock.mock.calls[0][0]).toBe(BUDGET_APP_UPSTREAM.userUrl);
    vi.unstubAllGlobals();
  });

  it("does not add PKCE or scope for YNAB", async () => {
    const provider = makeProvider(YNAB_UPSTREAM);
    const url = await startAuthorize(provider);
    expect(url.searchParams.has("code_challenge")).toBe(false);
    expect(url.searchParams.has("scope")).toBe(false);
  });
});

describe("UpstreamOAuthProvider registration allowlist and consent", () => {
  it("refuses to register a redirect URI that isn't allowed", async () => {
    const provider = makeProvider();
    await expect(
      Promise.resolve().then(() =>
        provider.clientsStore.registerClient!({
          redirect_uris: [CLAUDE_CALLBACK, "https://evil.example/cb"],
        } as Parameters<typeof provider.clientsStore.registerClient>[0])
      )
    ).rejects.toThrow("redirect_uri is not allowed on this server");
  });

  it("registers loopback URIs when the policy allows them", async () => {
    const provider = new UpstreamOAuthProvider(YNAB_UPSTREAM, SERVER_URL, {
      allowed: [],
      allowLoopback: true,
    });
    const registered = await provider.clientsStore.registerClient!({
      redirect_uris: ["http://localhost:4321/cb"],
    } as Parameters<typeof provider.clientsStore.registerClient>[0]);
    expect(registered.redirect_uris).toContain("http://localhost:4321/cb");
  });

  it("shows a consent page that can't be framed and doesn't touch the upstream", async () => {
    const provider = makeProvider();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = consentRes();
    await provider.authorize(
      { ...fakeClient, client_name: "Claude" } as never,
      { redirectUri: CLAUDE_CALLBACK, state: "s", codeChallenge: "c", scopes: [] },
      res as never
    );
    expect(res.statusCode).toBe(200);
    expect(res.headers["X-Frame-Options"]).toBe("DENY");
    expect(res.headers["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
    expect(res.headers["Cache-Control"]).toBe("no-store");
    expect(res.html).toContain("Claude");
    expect(res.html).toContain("claude.ai");
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("sends the browser to the upstream on Allow", async () => {
    const provider = makeProvider();
    const url = await authorizeAndAllow(provider, {
      redirectUri: CLAUDE_CALLBACK,
      codeChallenge: "c",
    });
    expect(url.origin + url.pathname).toBe(YNAB_UPSTREAM.authorizeUrl);
    expect(url.searchParams.get("redirect_uri")).toBe(`${SERVER_URL}/oauth/callback`);
  });

  it("sends the browser back with access_denied on Deny", async () => {
    const provider = makeProvider();
    const res = consentRes();
    await provider.authorize(
      fakeClient as never,
      { redirectUri: CLAUDE_CALLBACK, state: "client-state", codeChallenge: "c", scopes: [] },
      res as never
    );
    const back = new URL(provider.handleConsent(consentIdFrom(res.html), "deny"));
    expect(back.origin + back.pathname).toBe(CLAUDE_CALLBACK);
    expect(back.searchParams.get("error")).toBe("access_denied");
    expect(back.searchParams.get("state")).toBe("client-state");
    expect(back.searchParams.get("code")).toBeNull();
  });

  it("accepts each consent id once", async () => {
    const provider = makeProvider();
    const res = consentRes();
    await provider.authorize(
      fakeClient as never,
      { redirectUri: CLAUDE_CALLBACK, codeChallenge: "c", scopes: [] },
      res as never
    );
    const id = consentIdFrom(res.html);
    provider.handleConsent(id, "allow");
    expect(() => provider.handleConsent(id, "allow")).toThrow("expired");
  });

  it("refuses an unknown consent id", () => {
    const provider = makeProvider();
    expect(() => provider.handleConsent("made-up", "allow")).toThrow("expired");
  });
});
