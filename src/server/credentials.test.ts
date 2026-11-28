import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decryptVaultValue, encryptVaultValue } from "./vault-crypto";
import { getCredentialSecretField, getCredentialSecretPresence, getCredentialSecrets, listCredentials, permanentlyDeleteCredential, setCredentialArchived, updateCredential } from "./credentials";
import type { CredentialInput, CredentialSecrets } from "../types/credential";

const { databaseQuery } = vi.hoisted(() => ({ databaseQuery: vi.fn() }));
vi.mock("./db", () => ({ getSql: () => ({ query: databaseQuery }) }));

const credentialId = "edc1774f-d93d-4d78-baba-35c70b784043";
const clientId = "a5b3c933-ecf0-42a9-8217-0ec47a0d2a87";
const rowBase = {
  id: credentialId, client_id: clientId, client_name: "Synthetic Client", domain_id: null, domain_name: null,
  name: "Staging database", category: "database", provider: "Sample Provider", login_url: "https://example.invalid",
  expiration_date: null, public_custom_fields: [], archived_at: null,
  created_at: "2026-10-27T12:00:00.000Z", updated_at: "2026-10-27T12:00:00.000Z",
};

function credentialInput(overrides: Partial<CredentialInput> = {}): CredentialInput {
  return {
    clientId, domainId: null, name: "Staging database", category: "database", provider: "Sample Provider",
    loginUrl: "https://example.invalid", expirationDate: null, username: "", password: "", apiKey: "",
    accessToken: "", clientIdValue: "", clientSecret: "", confidentialNotes: "", customFields: [],
    ...overrides,
  };
}

function rowWithSecrets(secrets: CredentialSecrets) {
  const envelope = encryptVaultValue(secrets, { recordType: "credential", recordId: credentialId, clientId });
  return {
    ...rowBase,
    encryption_key_version: envelope.keyVersion,
    encryption_nonce: envelope.nonce,
    encrypted_payload: envelope.ciphertext,
    encryption_tag: envelope.tag,
  };
}

describe("credential data access", () => {
  beforeEach(() => {
    databaseQuery.mockReset();
    vi.stubEnv("CREDENTIAL_ENCRYPTION_KEYS_JSON", JSON.stringify({ 1: Buffer.alloc(32, 17).toString("base64url") }));
    vi.stubEnv("CREDENTIAL_ENCRYPTION_ACTIVE_VERSION", "1");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("keeps secret payloads out of global list queries and responses", async () => {
    databaseQuery.mockResolvedValueOnce([{ ...rowBase, encrypted_payload: "DATABASE_SENTINEL", encryption_nonce: "SECRET_SENTINEL" }]);
    const result = await listCredentials({ search: "database" });
    expect(databaseQuery.mock.calls[0][0]).not.toContain("encrypted_payload");
    expect(databaseQuery.mock.calls[0][0]).not.toContain("encryption_nonce");
    expect(JSON.stringify(result)).not.toContain("DATABASE_SENTINEL");
    expect(JSON.stringify(result)).not.toContain("SECRET_SENTINEL");
    expect(result[0]).not.toHaveProperty("secrets");
    expect(result[0]).not.toHaveProperty("username");
  });

  it("decrypts exactly one requested credential and writes a value-free activity event", async () => {
    const context = { recordType: "credential" as const, recordId: credentialId, clientId };
    const envelope = encryptVaultValue({ username: "synthetic-user", password: "synthetic-secret", apiKey: "", accessToken: "", clientIdValue: "", clientSecret: "", confidentialNotes: "", confidentialCustomFields: [] }, context);
    databaseQuery.mockResolvedValueOnce([{ ...rowBase, encryption_key_version: envelope.keyVersion, encryption_nonce: envelope.nonce, encrypted_payload: envelope.ciphertext, encryption_tag: envelope.tag }]).mockResolvedValueOnce([]);
    const result = await getCredentialSecrets(credentialId);
    expect(result.secrets.password).toBe("synthetic-secret");
    expect(databaseQuery.mock.calls[0][0]).toContain("WHERE cr.id = $1::uuid");
    expect(databaseQuery.mock.calls[1][0]).toBe("INSERT INTO credential_activity_log (credential_id, client_id, event_type) VALUES ($1::uuid, $2::uuid, $3)");
    expect(databaseQuery.mock.calls[1][1]).toEqual([credentialId, clientId, "credential.secret_accessed"]);
  });

  it("archives and restores credentials with event-only history and no deletion", async () => {
    databaseQuery.mockResolvedValueOnce([{ id: credentialId, client_id: clientId }]).mockResolvedValueOnce([rowBase]);
    await setCredentialArchived(credentialId, true);
    expect(databaseQuery.mock.calls[0][0]).toContain("UPDATE credentials SET archived_at = now()");
    expect(databaseQuery.mock.calls[0][1]).toEqual([credentialId, "credential.archived"]);
    expect(databaseQuery.mock.calls[0][0]).not.toContain("DELETE");
    expect(databaseQuery.mock.calls[1][0]).not.toContain("encrypted_payload");
  });

  it("permanently removes the credential row and its encrypted payload without reading secrets", async () => {
    databaseQuery.mockResolvedValueOnce([{ id: credentialId }]);

    await expect(permanentlyDeleteCredential(credentialId)).resolves.toBeUndefined();

    expect(databaseQuery).toHaveBeenCalledOnce();
    expect(databaseQuery.mock.calls[0][0]).toBe("DELETE FROM credentials WHERE id = $1::uuid RETURNING id");
    expect(databaseQuery.mock.calls[0][1]).toEqual([credentialId]);
    expect(String(databaseQuery.mock.calls[0][0])).not.toContain("encrypted_payload");
  });

  it("reports a missing credential during permanent deletion", async () => {
    databaseQuery.mockResolvedValueOnce([]);

    await expect(permanentlyDeleteCredential(credentialId)).rejects.toMatchObject({
      status: 404,
      code: "CREDENTIAL_NOT_FOUND",
    });
  });

  it("returns only the explicitly requested confidential field for copy actions", async () => {
    const context = { recordType: "credential" as const, recordId: credentialId, clientId };
    const envelope = encryptVaultValue({ username: "synthetic-user", password: "synthetic-password", apiKey: "unrequested-api-key", accessToken: "", clientIdValue: "", clientSecret: "", confidentialNotes: "", confidentialCustomFields: [] }, context);
    databaseQuery.mockResolvedValueOnce([{ ...rowBase, encryption_key_version: envelope.keyVersion, encryption_nonce: envelope.nonce, encrypted_payload: envelope.ciphertext, encryption_tag: envelope.tag }]).mockResolvedValueOnce([]);
    await expect(getCredentialSecretField(credentialId, "password")).resolves.toBe("synthetic-password");
    expect(databaseQuery.mock.calls[0][0]).toContain("WHERE cr.id = $1::uuid");
    expect(databaseQuery.mock.calls[1][1]).toEqual([credentialId, clientId, "credential.secret_accessed"]);
  });

  it("returns saved-value indicators for edit without returning confidential values", async () => {
    const row = rowWithSecrets({
      username: "synthetic-user", password: "synthetic-password", apiKey: "", accessToken: "synthetic-token",
      clientIdValue: "", clientSecret: "", confidentialNotes: "synthetic-note",
      confidentialCustomFields: [{ name: "Recovery code", value: "synthetic-recovery" }],
    });
    databaseQuery.mockResolvedValueOnce([row]);

    const presence = await getCredentialSecretPresence(credentialId);

    expect(presence).toEqual({
      username: true, password: true, apiKey: false, accessToken: true,
      clientIdValue: false, clientSecret: false, confidentialNotes: true,
      confidentialCustomFieldNames: ["Recovery code"],
    });
    expect(JSON.stringify(presence)).not.toContain("synthetic-password");
    expect(JSON.stringify(presence)).not.toContain("synthetic-recovery");
  });

  it("preserves blank confidential replacements and explicitly replaces or clears saved fields", async () => {
    const original: CredentialSecrets = {
      username: "synthetic-existing-user", password: "synthetic-existing-password",
      apiKey: "synthetic-existing-api-key", accessToken: "synthetic-existing-token",
      clientIdValue: "synthetic-existing-client-id", clientSecret: "synthetic-existing-client-secret",
      confidentialNotes: "synthetic-existing-note",
      confidentialCustomFields: [
        { name: "Recovery code", value: "synthetic-existing-recovery" },
        { name: "Support PIN", value: "synthetic-existing-pin" },
      ],
    };
    const currentRow = rowWithSecrets(original);
    databaseQuery
      .mockResolvedValueOnce([currentRow])
      .mockResolvedValueOnce([{ id: clientId }])
      .mockResolvedValueOnce([{ id: credentialId }])
      .mockResolvedValueOnce([rowBase]);

    await updateCredential(credentialId, credentialInput({
      apiKey: "synthetic-replacement-api-key",
      clearConfidentialFields: ["clientSecret", "confidentialNotes"],
      customFields: [
        { name: "Recovery code", value: "", confidential: true },
        { name: "Support PIN", value: "", confidential: true },
        { name: "Backup token", value: "synthetic-replacement-custom", confidential: true },
      ],
      clearCustomFields: ["Recovery code"],
    }));

    const updateCall = databaseQuery.mock.calls[2];
    const parameters = updateCall[1] as unknown[];
    const savedSecrets = decryptVaultValue<CredentialSecrets>({
      keyVersion: parameters[9] as number,
      nonce: parameters[10] as string,
      ciphertext: parameters[11] as string,
      tag: parameters[12] as string,
    }, { recordType: "credential", recordId: credentialId, clientId });

    expect(savedSecrets).toEqual({
      username: "synthetic-existing-user",
      password: "synthetic-existing-password",
      apiKey: "synthetic-replacement-api-key",
      accessToken: "synthetic-existing-token",
      clientIdValue: "synthetic-existing-client-id",
      clientSecret: "",
      confidentialNotes: "",
      confidentialCustomFields: [
        { name: "Support PIN", value: "synthetic-existing-pin" },
        { name: "Backup token", value: "synthetic-replacement-custom" },
      ],
    });
    expect(updateCall[0]).toContain("AND encrypted_payload = $16");
    expect(parameters).not.toContain("synthetic-existing-password");
    expect(parameters).not.toContain("synthetic-replacement-api-key");
    expect(parameters).not.toContain("synthetic-existing-recovery");
  });

  it("rejects an edit if the encrypted record changed during the update", async () => {
    const currentRow = rowWithSecrets({
      username: "", password: "", apiKey: "", accessToken: "", clientIdValue: "",
      clientSecret: "", confidentialNotes: "", confidentialCustomFields: [],
    });
    databaseQuery
      .mockResolvedValueOnce([currentRow])
      .mockResolvedValueOnce([{ id: clientId }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: credentialId }]);

    await expect(updateCredential(credentialId, credentialInput())).rejects.toMatchObject({
      status: 409,
      code: "CREDENTIAL_CHANGED",
    });
    expect(databaseQuery.mock.calls[2][0]).toContain("AND encryption_key_version = $14");
  });
});
