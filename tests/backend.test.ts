import { describe, it, expect } from "vitest";
import { loadBackend } from "../src/backend.js";

const BUDGET_APP_ENV = {
  BACKEND: "budget-app",
  BUDGET_APP_API_URL: "https://budget.example.com/api/v1/",
  BUDGET_APP_SUPABASE_URL: "https://project.supabase.co",
  BUDGET_APP_CLIENT_ID: "client-id",
  BUDGET_APP_CLIENT_SECRET: "client-secret",
};

describe("loadBackend", () => {
  it("defaults to YNAB with every tool, so existing deployments don't change", () => {
    const backend = loadBackend({ YNAB_CLIENT_ID: "id", YNAB_CLIENT_SECRET: "secret" }, true);
    expect(backend.id).toBe("ynab");
    expect(backend.apiBaseUrl).toBeUndefined();
    expect(backend.capabilities).toEqual({ writes: true, payeeLocations: true });
    expect(backend.oauth?.usePkce).toBe(false);
    expect(backend.oauth?.tokenUrl).toBe("https://api.youneedabudget.com/oauth/token");
  });

  it("needs no OAuth credentials for YNAB in stdio mode", () => {
    expect(loadBackend({}, false).id).toBe("ynab");
  });

  it("names missing YNAB credentials in HTTP mode", () => {
    expect(() => loadBackend({ YNAB_CLIENT_ID: "id" }, true)).toThrow("YNAB_CLIENT_SECRET");
  });

  it("points the budget app at its API and its Supabase OAuth server, read-only", () => {
    const backend = loadBackend(BUDGET_APP_ENV, true);
    expect(backend.id).toBe("budget-app");
    expect(backend.apiBaseUrl).toBe("https://budget.example.com/api/v1");
    expect(backend.capabilities).toEqual({ writes: false, payeeLocations: false });
    expect(backend.oauth).toMatchObject({
      authorizeUrl: "https://project.supabase.co/auth/v1/oauth/authorize",
      tokenUrl: "https://project.supabase.co/auth/v1/oauth/token",
      userUrl: "https://budget.example.com/api/v1/user",
      clientId: "client-id",
      clientSecret: "client-secret",
      usePkce: true,
    });
  });

  it("names every missing budget app variable", () => {
    expect(() => loadBackend({ BACKEND: "budget-app" }, true)).toThrow(
      "BUDGET_APP_API_URL, BUDGET_APP_SUPABASE_URL, BUDGET_APP_CLIENT_ID, BUDGET_APP_CLIENT_SECRET"
    );
  });

  it("refuses the budget app in stdio mode", () => {
    expect(() => loadBackend(BUDGET_APP_ENV, false)).toThrow("HTTP mode only");
  });

  it("refuses an unknown backend", () => {
    expect(() => loadBackend({ BACKEND: "mint" }, true)).toThrow('Unknown BACKEND "mint"');
  });
});
