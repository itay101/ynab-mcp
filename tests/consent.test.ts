import { describe, it, expect } from "vitest";
import {
  DEFAULT_ALLOWED_REDIRECT_URIS,
  isRedirectAllowed,
  loadRedirectPolicy,
  renderConsentPage,
} from "../src/consent.js";

describe("loadRedirectPolicy", () => {
  it("allows only Claude's callback by default", () => {
    const policy = loadRedirectPolicy({});
    expect(policy.allowed).toEqual(DEFAULT_ALLOWED_REDIRECT_URIS);
    expect(policy.allowLoopback).toBe(false);
  });

  it("takes a comma-separated list in place of the default", () => {
    const policy = loadRedirectPolicy({
      ALLOWED_REDIRECT_URIS: " https://a.example/cb , https://b.example/cb ,",
    });
    expect(policy.allowed).toEqual(["https://a.example/cb", "https://b.example/cb"]);
  });

  it("turns loopback on only for the exact value true", () => {
    expect(loadRedirectPolicy({ ALLOW_LOOPBACK_REDIRECTS: "true" }).allowLoopback).toBe(true);
    expect(loadRedirectPolicy({ ALLOW_LOOPBACK_REDIRECTS: "1" }).allowLoopback).toBe(false);
  });
});

describe("isRedirectAllowed", () => {
  const policy = { allowed: ["https://claude.ai/api/mcp/auth_callback"], allowLoopback: false };

  it("matches allowed URIs exactly", () => {
    expect(isRedirectAllowed("https://claude.ai/api/mcp/auth_callback", policy)).toBe(true);
    expect(isRedirectAllowed("https://claude.ai/api/mcp/auth_callback?x=1", policy)).toBe(false);
    expect(isRedirectAllowed("https://claude.ai.evil.example/api/mcp/auth_callback", policy)).toBe(false);
    expect(isRedirectAllowed("https://evil.example/cb", policy)).toBe(false);
  });

  it("refuses loopback unless it's turned on", () => {
    expect(isRedirectAllowed("http://localhost:4321/cb", policy)).toBe(false);
    const withLoopback = { ...policy, allowLoopback: true };
    expect(isRedirectAllowed("http://localhost:4321/cb", withLoopback)).toBe(true);
    expect(isRedirectAllowed("http://127.0.0.1:9/cb", withLoopback)).toBe(true);
    expect(isRedirectAllowed("https://localhost.evil.example/cb", withLoopback)).toBe(false);
    expect(isRedirectAllowed("not a url", withLoopback)).toBe(false);
  });
});

describe("renderConsentPage", () => {
  it("names the app and the host it returns to, and escapes both", () => {
    const html = renderConsentPage({
      consentId: "abc",
      clientName: `<script>alert("x")</script>`,
      redirectUri: "https://claude.ai/api/mcp/auth_callback",
      upstreamName: "YNAB",
    });
    expect(html).toContain("claude.ai");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain('name="consent_id" value="abc"');
  });

  it("calls an app with no name unnamed", () => {
    const html = renderConsentPage({
      consentId: "abc",
      redirectUri: "https://claude.ai/api/mcp/auth_callback",
      upstreamName: "YNAB",
    });
    expect(html).toContain("An unnamed app");
  });
});
