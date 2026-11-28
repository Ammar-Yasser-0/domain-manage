import { describe, expect, it } from "vitest";
import { normalizeApiRequest, resolveApiHandler } from "./api-router.js";

const credentialId = "2a27b9a9-85f7-42a4-9c18-f32943c06d0c";

describe("consolidated API router", () => {
  it.each([
    "/api/auth/login",
    "/api/auth/logout",
    "/api/auth/session",
    "/api/clients",
    "/api/clients/" + credentialId,
    "/api/clients/" + credentialId + "/private-notes",
    "/api/credentials",
    "/api/credentials/" + credentialId,
    "/api/credentials/" + credentialId + "/secrets",
    "/api/domains",
    "/api/domains/" + credentialId,
    "/api/domains/" + credentialId + "/history",
    "/api/domains/" + credentialId + "/renew",
    "/api/exports/domains",
    "/api/vault/activity",
    "/api/vault/lock",
    "/api/vault/session",
    "/api/vault/unlock",
  ])("resolves the existing endpoint %s", (pathname) => {
    expect(resolveApiHandler(pathname)).not.toBeNull();
  });

  it("preserves endpoint query parameters when routing through the shared function", () => {
    const request = new Request(
      "https://domainflow.example/api/index?__df_path=domains&clientId=" + credentialId + "&status=active",
    );

    const routed = normalizeApiRequest(request);
    const url = new URL(routed.url);

    expect(url.pathname).toBe("/api/domains");
    expect(url.searchParams.get("clientId")).toBe(credentialId);
    expect(url.searchParams.get("status")).toBe("active");
    expect(url.searchParams.has("__df_path")).toBe(false);
  });

  it("does not let a route query parameter override an already-routed API path", () => {
    const request = new Request(
      "https://domainflow.example/api/domains?__df_path=vault/unlock",
    );

    const routed = normalizeApiRequest(request);

    expect(new URL(routed.url).pathname).toBe("/api/domains");
    expect(new URL(routed.url).searchParams.has("__df_path")).toBe(false);
  });

  it("returns no handler for unrecognized paths", () => {
    expect(resolveApiHandler("/api/admin/export-secrets")).toBeNull();
  });
});