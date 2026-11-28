import { describe, expect, it } from "vitest";
import { createVaultSessionToken, verifyVaultSessionToken } from "./auth";

describe("vault session tokens", () => {
  it("expire after ten minutes and require the signing secret", () => {
    const secret = Buffer.alloc(32, 9);
    const now = Date.UTC(2026, 10, 27, 12, 0, 0);
    const token = createVaultSessionToken(secret, now);
    expect(verifyVaultSessionToken(token, secret, now)).toBe(true);
    expect(verifyVaultSessionToken(token, secret, now + 9 * 60_000)).toBe(true);
    expect(verifyVaultSessionToken(token, secret, now + 10 * 60_000)).toBe(false);
    expect(verifyVaultSessionToken(token, Buffer.alloc(32, 8), now)).toBe(false);
  });
});
