import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPasswordHash, createSessionToken, createVaultSessionToken,
  getVaultSessionCookieName, getSessionCookieName, withVaultAuthenticatedApi,
} from "./auth";
import { jsonResponse } from "./http";

const { databaseQuery } = vi.hoisted(() => ({ databaseQuery: vi.fn() }));
vi.mock("./db", () => ({ getSql: () => ({ query: databaseQuery }) }));

describe("vault API authorization", () => {
  beforeEach(async () => {
    databaseQuery.mockReset();
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("APP_PASSWORD_HASH", await createPasswordHash("synthetic app password"));
    vi.stubEnv("SESSION_SECRET", Buffer.alloc(32, 1).toString("base64url"));
    vi.stubEnv("VAULT_PASSWORD_HASH", await createPasswordHash("synthetic vault password"));
    vi.stubEnv("VAULT_SESSION_SECRET", Buffer.alloc(32, 2).toString("base64url"));
  });
  afterEach(() => vi.unstubAllEnvs());

  it("requires a live server-side vault session in addition to the app cookie", async () => {
    const sessionSecret = Buffer.alloc(32, 2);
    const appSecret = Buffer.alloc(32, 1);
    const handler = withVaultAuthenticatedApi(async () => jsonResponse({ ok: true }));
    const cookies = `${getSessionCookieName()}=${createSessionToken(appSecret)}; ${getVaultSessionCookieName()}=${createVaultSessionToken(sessionSecret)}`;
    databaseQuery.mockResolvedValueOnce([{ session_key: "active" }]).mockResolvedValueOnce([{ session_key: "active" }]);
    const response = await handler(new Request("https://domainflow.example/api/test", { headers: { cookie: cookies } }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("set-cookie")).toContain(getVaultSessionCookieName() + "=");
    expect(databaseQuery).toHaveBeenCalledTimes(2);
    expect(databaseQuery.mock.calls[0][0]).toContain("revoked_at IS NULL AND expires_at > now()");
    expect(databaseQuery.mock.calls[1][0]).toContain("last_activity_at = now()");
  });

  it("denies a signed vault cookie after its server-side session is revoked", async () => {
    const handler = withVaultAuthenticatedApi(async () => new Response("must not run"));
    const cookies = `${getSessionCookieName()}=${createSessionToken(Buffer.alloc(32, 1))}; ${getVaultSessionCookieName()}=${createVaultSessionToken(Buffer.alloc(32, 2))}`;
    databaseQuery.mockResolvedValueOnce([]);
    const response = await handler(new Request("https://domainflow.example/api/test", { headers: { cookie: cookies } }));
    expect(response.status).toBe(423);
    expect(await response.text()).toContain("VAULT_LOCKED");
    expect(databaseQuery).toHaveBeenCalledOnce();
  });
});
