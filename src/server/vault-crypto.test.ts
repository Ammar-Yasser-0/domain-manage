import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decryptVaultValue, encryptVaultValue } from "./vault-crypto";
import { ApiError } from "./http";

const context = { recordType: "credential" as const, recordId: "edc1774f-d93d-4d78-baba-35c70b784043", clientId: "a5b3c933-ecf0-42a9-8217-0ec47a0d2a87" };

describe("vault encryption envelope", () => {
  beforeEach(() => {
    vi.stubEnv("CREDENTIAL_ENCRYPTION_KEYS_JSON", JSON.stringify({ 1: Buffer.alloc(32, 17).toString("base64url") }));
    vi.stubEnv("CREDENTIAL_ENCRYPTION_ACTIVE_VERSION", "1");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("round-trips a credential payload using a unique nonce for each encryption", () => {
    const value = { username: "synthetic-user", password: "synthetic-test-value" };
    const first = encryptVaultValue(value, context);
    const second = encryptVaultValue(value, context);
    expect(first.keyVersion).toBe(1);
    expect(first.nonce).not.toBe(second.nonce);
    expect(decryptVaultValue(first, context)).toEqual(value);
    expect(first.ciphertext).not.toContain("synthetic-test-value");
  });

  it("rejects tampering, wrong record context, and an unavailable key version", () => {
    const envelope = encryptVaultValue({ secret: "synthetic" }, context);
    const tampered = { ...envelope, ciphertext: Buffer.from("tampered").toString("base64url") };
    expect(() => decryptVaultValue(tampered, context)).toThrow(ApiError);
    expect(() => decryptVaultValue(envelope, { ...context, clientId: "4f3ad21b-c5e6-48cb-bc20-4e58c2e1a931" })).toThrow(ApiError);
    vi.stubEnv("CREDENTIAL_ENCRYPTION_KEYS_JSON", JSON.stringify({ 2: Buffer.alloc(32, 23).toString("base64url") }));
    vi.stubEnv("CREDENTIAL_ENCRYPTION_ACTIVE_VERSION", "2");
    expect(() => decryptVaultValue(envelope, context)).toThrow(ApiError);
  });
});
