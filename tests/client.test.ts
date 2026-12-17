import { describe, it, expect, vi } from "vitest";

vi.mock("ynab", () => ({
  API: vi.fn().mockImplementation((token: string) => ({ token })),
}));

describe("getClient", () => {
  it("returns a ynab.API instance for the given token", async () => {
    const { getClient } = await import("../src/client.js");
    const client = getClient("my-token");
    expect(client).toBeDefined();
    expect((client as unknown as { token: string }).token).toBe("my-token");
  });

  it("returns a new instance on each call (no singleton)", async () => {
    const { getClient } = await import("../src/client.js");
    const a = getClient("tok-1");
    const b = getClient("tok-2");
    expect(a).not.toBe(b);
  });
});

describe("setApiBaseUrl", () => {
  it("sends requests to another YNAB-shaped API when set, and back to YNAB when cleared", async () => {
    const ynab = await import("ynab");
    const { getClient, setApiBaseUrl } = await import("../src/client.js");

    setApiBaseUrl("https://budget.example.com/api/v1");
    getClient("tok");
    expect(vi.mocked(ynab.API)).toHaveBeenLastCalledWith("tok", "https://budget.example.com/api/v1");

    setApiBaseUrl(undefined);
    getClient("tok");
    expect(vi.mocked(ynab.API)).toHaveBeenLastCalledWith("tok");
  });
});
