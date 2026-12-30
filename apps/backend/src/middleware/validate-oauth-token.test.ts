import { beforeEach, describe, expect, it, vi } from "vitest";

// The gateway validates bearer tokens on every MCP request. It must not call
// itself over HTTP, and must never drop a row that still holds a valid refresh
// token: that would force the user to reconnect.

const repo = vi.hoisted(() => ({
  getAccessToken: vi.fn(),
  deleteAccessToken: vi.fn(),
}));

vi.mock("@/utils/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../db/repositories/oauth.repo", () => ({ oauthRepository: repo }));
vi.mock("../db/repositories/api-keys.repo", () => ({
  ApiKeysRepository: class {},
}));

const { validateOAuthToken } = await import("./api-key-oauth.middleware");

const row = (expiresInMs: number, scope = "admin") => ({
  access_token: "mcp_token_x",
  user_id: "user-1",
  scope,
  expires_at: new Date(Date.now() + expiresInMs),
});

describe("validateOAuthToken", () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  beforeEach(() => vi.clearAllMocks());

  it("accepts an active token without any HTTP call", async () => {
    repo.getAccessToken.mockResolvedValue(row(60_000, "admin read"));
    expect(await validateOAuthToken("mcp_token_x")).toEqual({
      valid: true,
      user_id: "user-1",
      scopes: ["admin", "read"],
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects an expired token but keeps its refresh token", async () => {
    repo.getAccessToken.mockResolvedValue(row(-1));
    expect((await validateOAuthToken("mcp_token_x")).valid).toBe(false);
    expect(repo.deleteAccessToken).not.toHaveBeenCalled();
  });

  it("rejects unknown and foreign tokens", async () => {
    repo.getAccessToken.mockResolvedValue(null);
    expect((await validateOAuthToken("mcp_token_y")).valid).toBe(false);
    expect((await validateOAuthToken("autre")).valid).toBe(false);
    expect(repo.getAccessToken).toHaveBeenCalledTimes(1);
  });

  it("rejects the token when the store is unavailable", async () => {
    repo.getAccessToken.mockRejectedValue(new Error("db down"));
    expect((await validateOAuthToken("mcp_token_x")).valid).toBe(false);
  });
});
