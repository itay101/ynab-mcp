import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Response } from "express";
import type {
  OAuthServerProvider,
  AuthorizationParams,
} from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { OAuthRegisteredClientsStore } from "@modelcontextprotocol/sdk/server/auth/clients.js";
import type {
  OAuthClientInformationFull,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { UpstreamOAuthConfig } from "./backend.js";

interface PendingAuth {
  clientRedirectUri: string;
  clientState?: string;
  codeChallenge: string;
  /** Our own PKCE verifier for the upstream, when it takes PKCE. */
  upstreamCodeVerifier?: string;
  expiresAt: number;
}

interface PendingCode {
  upstreamAccessToken: string;
  upstreamRefreshToken: string;
  upstreamExpiresIn: number;
  codeChallenge: string;
  expiresAt: number;
}

interface UpstreamTokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in?: number;
}

function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/**
 * The OAuth server MCP clients sign in to. It forwards each sign-in to the
 * upstream service (YNAB or the budget app's Supabase OAuth server) and hands
 * the upstream's tokens back to the MCP client.
 */
export class UpstreamOAuthProvider implements OAuthServerProvider {
  private readonly upstream: UpstreamOAuthConfig;
  private readonly callbackUrl: string;

  private readonly _clients = new Map<string, OAuthClientInformationFull>();
  private readonly _pendingAuths = new Map<string, PendingAuth>();
  private readonly _pendingCodes = new Map<string, PendingCode>();

  constructor(upstream: UpstreamOAuthConfig, serverUrl: string) {
    this.upstream = upstream;
    this.callbackUrl = `${serverUrl}/oauth/callback`;
  }

  get clientsStore(): OAuthRegisteredClientsStore {
    return {
      getClient: (clientId: string) => this._clients.get(clientId),
      registerClient: (clientData) => {
        const clientId = randomUUID();
        const client: OAuthClientInformationFull = {
          ...clientData,
          client_id: clientId,
          client_id_issued_at: Math.floor(Date.now() / 1000),
        };
        this._clients.set(clientId, client);
        return client;
      },
    };
  }

  async authorize(
    _client: OAuthClientInformationFull,
    params: AuthorizationParams,
    res: Response
  ): Promise<void> {
    this._cleanupExpired();
    const serverState = randomUUID();
    const upstreamCodeVerifier = this.upstream.usePkce
      ? randomBytes(32).toString("base64url")
      : undefined;
    this._pendingAuths.set(serverState, {
      clientRedirectUri: params.redirectUri,
      clientState: params.state,
      codeChallenge: params.codeChallenge,
      upstreamCodeVerifier,
      expiresAt: Date.now() + 10 * 60 * 1000,
    });
    const url = new URL(this.upstream.authorizeUrl);
    url.searchParams.set("client_id", this.upstream.clientId);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("redirect_uri", this.callbackUrl);
    url.searchParams.set("state", serverState);
    if (this.upstream.scope) url.searchParams.set("scope", this.upstream.scope);
    if (upstreamCodeVerifier) {
      url.searchParams.set("code_challenge", pkceChallenge(upstreamCodeVerifier));
      url.searchParams.set("code_challenge_method", "S256");
    }
    res.redirect(url.toString());
  }

  async handleCallback(code: string, serverState: string): Promise<string> {
    this._cleanupExpired();
    const pending = this._pendingAuths.get(serverState);
    if (!pending) throw new Error("OAuth state not found or expired");
    this._pendingAuths.delete(serverState);

    const params = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: this.upstream.clientId,
      client_secret: this.upstream.clientSecret,
      redirect_uri: this.callbackUrl,
    });
    if (pending.upstreamCodeVerifier) params.set("code_verifier", pending.upstreamCodeVerifier);
    const tokens = await this._postToken(params, "token exchange");

    const ourCode = randomUUID();
    this._pendingCodes.set(ourCode, {
      upstreamAccessToken: tokens.access_token,
      upstreamRefreshToken: tokens.refresh_token,
      upstreamExpiresIn: tokens.expires_in ?? this.upstream.defaultExpiresIn,
      codeChallenge: pending.codeChallenge,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });

    const redirectUrl = new URL(pending.clientRedirectUri);
    redirectUrl.searchParams.set("code", ourCode);
    if (pending.clientState) redirectUrl.searchParams.set("state", pending.clientState);
    return redirectUrl.toString();
  }

  async challengeForAuthorizationCode(
    _client: OAuthClientInformationFull,
    code: string
  ): Promise<string> {
    this._cleanupExpired();
    const pending = this._pendingCodes.get(code);
    if (!pending) throw new Error("Authorization code not found or expired");
    return pending.codeChallenge;
  }

  async exchangeAuthorizationCode(
    _client: OAuthClientInformationFull,
    code: string
  ): Promise<OAuthTokens> {
    this._cleanupExpired();
    const pending = this._pendingCodes.get(code);
    if (!pending) throw new Error("Authorization code not found or expired");
    this._pendingCodes.delete(code);
    return {
      access_token: pending.upstreamAccessToken,
      refresh_token: pending.upstreamRefreshToken,
      token_type: "bearer",
      expires_in: pending.upstreamExpiresIn,
    };
  }

  async exchangeRefreshToken(
    _client: OAuthClientInformationFull,
    refreshToken: string
  ): Promise<OAuthTokens> {
    console.log(`[auth] exchangeRefreshToken called — attempting ${this.upstream.name} token refresh`);
    const params = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: this.upstream.clientId,
      client_secret: this.upstream.clientSecret,
    });
    const tokens = await this._postToken(params, "token refresh");
    console.log("[auth] exchangeRefreshToken succeeded — new tokens issued");
    return {
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      token_type: "bearer",
      expires_in: tokens.expires_in ?? this.upstream.defaultExpiresIn,
    };
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const response = await fetch(this.upstream.userUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });
    console.log(`[auth] verifyAccessToken status=${response.status}`);
    if (!response.ok) {
      throw new InvalidTokenError(`Invalid or expired ${this.upstream.name} token`);
    }
    return {
      token,
      clientId: this.upstream.clientId,
      scopes: [],
      expiresAt: Math.floor(Date.now() / 1000) + this.upstream.defaultExpiresIn,
    };
  }

  private async _postToken(params: URLSearchParams, what: string): Promise<UpstreamTokenResponse> {
    const response = await fetch(this.upstream.tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params.toString(),
    });
    if (!response.ok) {
      console.log(`[auth] ${what} failed: ${response.status}`);
      throw new Error(`${this.upstream.name} ${what} failed: ${response.status}`);
    }
    return (await response.json()) as UpstreamTokenResponse;
  }

  private _cleanupExpired(): void {
    const now = Date.now();
    for (const [k, v] of this._pendingAuths) if (now > v.expiresAt) this._pendingAuths.delete(k);
    for (const [k, v] of this._pendingCodes) if (now > v.expiresAt) this._pendingCodes.delete(k);
  }
}
