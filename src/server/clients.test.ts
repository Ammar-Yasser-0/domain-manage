import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decryptVaultValue, encryptVaultValue } from "./vault-crypto";
import { getClientPrivateNotes, listClients, permanentlyDeleteClient, setClientArchived, updateClientPrivateNotes } from "./clients";

const { databaseQuery, databaseTransaction } = vi.hoisted(() => ({ databaseQuery: vi.fn(), databaseTransaction: vi.fn() }));
vi.mock("./db", () => ({ getSql: () => ({ query: databaseQuery, transaction: databaseTransaction }) }));

const clientId = "a5b3c933-ecf0-42a9-8217-0ec47a0d2a87";
const replacementClientId = "b5b3c933-ecf0-42a9-8217-0ec47a0d2a88";

describe("client data access", () => {
  beforeEach(() => {
    databaseQuery.mockReset();
    databaseTransaction.mockReset();
    vi.stubEnv("CREDENTIAL_ENCRYPTION_KEYS_JSON", JSON.stringify({ 1: Buffer.alloc(32, 21).toString("base64url") }));
    vi.stubEnv("CREDENTIAL_ENCRYPTION_ACTIVE_VERSION", "1");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("returns client metadata and counts without selecting encrypted notes", async () => {
    databaseQuery.mockResolvedValueOnce([{
      id: clientId, name: "Synthetic Client", contact_person: "Test Contact", email: "", phone: "", website: "",
      status: "active", notes: "General notes", archived_at: null, created_at: "2026-10-27T12:00:00.000Z",
      updated_at: "2026-10-27T12:00:00.000Z", domain_count: "2", credential_count: "3",
      private_notes_ciphertext: "SENSITIVE_SENTINEL",
    }]);
    const result = await listClients();
    expect(databaseQuery.mock.calls[0][0]).not.toContain("private_notes_ciphertext");
    expect(JSON.stringify(result)).not.toContain("SENSITIVE_SENTINEL");
    expect(result[0]).toMatchObject({ domainCount: 2, credentialCount: 3 });
  });

  it("stores and retrieves confidential notes only through the encrypted envelope", async () => {
    databaseQuery.mockResolvedValueOnce([{ id: clientId }]);
    await updateClientPrivateNotes(clientId, "synthetic confidential note");
    const updateArgs = databaseQuery.mock.calls[0][1] as unknown[];
    expect(JSON.stringify(updateArgs)).not.toContain("synthetic confidential note");
    const envelope = encryptVaultValue({ notes: "synthetic confidential note" }, {
      recordType: "client-private-notes", recordId: clientId, clientId,
    });
    databaseQuery.mockResolvedValueOnce([{
      id: clientId, private_notes_key_version: envelope.keyVersion, private_notes_nonce: envelope.nonce,
      private_notes_ciphertext: envelope.ciphertext, private_notes_tag: envelope.tag,
    }]).mockResolvedValueOnce([]);
    await expect(getClientPrivateNotes(clientId)).resolves.toEqual({ notes: "synthetic confidential note" });
    expect(databaseQuery.mock.calls[1][0]).toContain("private_notes_ciphertext");
    expect(databaseQuery.mock.calls[2][1]).toEqual([clientId, "client.private_notes_accessed"]);
  });

  it("archives a client without deleting its linked records", async () => {
    databaseQuery.mockResolvedValueOnce([{
      id: clientId, name: "Synthetic Client", contact_person: "", email: "", phone: "", website: "",
      status: "active", notes: "", archived_at: "2026-11-27T12:00:00.000Z", created_at: "2026-10-27T12:00:00.000Z",
      updated_at: "2026-11-27T12:00:00.000Z", domain_count: 1, credential_count: 2,
    }]);
    const archived = await setClientArchived(clientId, true);
    expect(databaseQuery.mock.calls[0][0]).toContain("UPDATE clients SET archived_at = now()");
    expect(databaseQuery.mock.calls[0][0]).not.toContain("DELETE");
    expect(archived).toMatchObject({ archivedAt: "2026-11-27T12:00:00.000Z", domainCount: 1, credentialCount: 2 });
  });

  it("deletes only the client and leaves domains unassigned when that option is selected", async () => {
    databaseTransaction.mockResolvedValueOnce([[{ id: clientId }], [], [], [], [{ snapshot_valid: 1 }], [{ id: clientId }]]);
    await permanentlyDeleteClient(clientId, {
      strategy: "keep-domains", expectedDomainCount: 2, expectedCredentialCount: 0, expectedRenewalHistoryCount: 3,
    });

    const statements = databaseQuery.mock.calls.map(([statement]) => String(statement));
    expect(databaseTransaction).toHaveBeenCalledOnce();
    expect(statements.at(-1)).toContain("DELETE FROM clients WHERE id = $1::uuid");
    expect(statements.some((statement) => statement.startsWith("DELETE FROM domains"))).toBe(false);
    expect(statements.some((statement) => statement.startsWith("DELETE FROM credentials"))).toBe(false);
    expect(statements[4]).toContain("SELECT 1 / CASE WHEN");
    expect(statements[4]).toContain("renewal_history");
  });

  it("returns not found when a client disappears during confirmation", async () => {
    databaseTransaction.mockRejectedValueOnce(Object.assign(new Error("division by zero"), { code: "22012" }));
    databaseQuery.mockResolvedValue([]);

    await expect(permanentlyDeleteClient(clientId, {
      strategy: "keep-domains", expectedDomainCount: 0, expectedCredentialCount: 0, expectedRenewalHistoryCount: 0,
    })).rejects.toMatchObject({ status: 404, code: "CLIENT_NOT_FOUND" });
    expect(databaseQuery.mock.calls.at(-1)?.[0]).toBe("SELECT id FROM clients WHERE id = $1::uuid");
  });

  it("deletes associated domains, renewal history by cascade, and credentials only for the explicit delete-all plan", async () => {
    databaseTransaction.mockResolvedValueOnce([[{ id: clientId }], [], [], [], [{ snapshot_valid: 1 }], [], [], [{ id: clientId }]]);
    await permanentlyDeleteClient(clientId, {
      strategy: "delete-associated-records", expectedDomainCount: 2, expectedCredentialCount: 3, expectedRenewalHistoryCount: 4,
    });

    const statements = databaseQuery.mock.calls.map(([statement]) => String(statement));
    expect(statements[5]).toContain("DELETE FROM credentials WHERE client_id = $1::uuid");
    expect(statements[6]).toContain("DELETE FROM domains WHERE client_id = $1::uuid");
    expect(statements[7]).toContain("DELETE FROM clients WHERE id = $1::uuid");
    expect(statements.join("\n")).not.toContain("DELETE FROM renewal_history");
    expect(databaseTransaction).toHaveBeenCalledOnce();
  });

  it("re-encrypts credentials for a replacement client without returning or passing plaintext values", async () => {
    const credentialId = "edc1774f-d93d-4d78-baba-35c70b784043";
    const originalSecrets = {
      username: "synthetic-user", password: "synthetic-password", apiKey: "synthetic-api-key",
      accessToken: "synthetic-token", clientIdValue: "", clientSecret: "", confidentialNotes: "",
      confidentialCustomFields: [{ name: "Recovery code", value: "synthetic-recovery" }],
    };
    const oldEnvelope = encryptVaultValue(originalSecrets, {
      recordType: "credential", recordId: credentialId, clientId,
    });
    databaseQuery.mockResolvedValueOnce([{
      id: credentialId, domain_id: "2a27b9a9-85f7-42a4-9c18-f32943c06d0c",
      encryption_key_version: oldEnvelope.keyVersion, encryption_nonce: oldEnvelope.nonce,
      encrypted_payload: oldEnvelope.ciphertext, encryption_tag: oldEnvelope.tag,
    }]);
    databaseTransaction.mockResolvedValueOnce([[{ id: clientId }, { id: replacementClientId }], [], [], [], [{ snapshot_valid: 1 }], [{ id: credentialId }], [{ id: clientId }]]);

    await permanentlyDeleteClient(clientId, {
      strategy: "keep-domains", replacementClientId, expectedDomainCount: 1,
      expectedCredentialCount: 1, expectedRenewalHistoryCount: 0,
    });

    const updateCall = databaseQuery.mock.calls.find(([statement]) => String(statement).startsWith("UPDATE credentials SET client_id"));
    expect(updateCall).toBeDefined();
    const parameters = updateCall?.[1] as unknown[];
    expect(parameters.slice(0, 2)).toEqual([credentialId, replacementClientId]);
    expect(parameters).not.toContain("synthetic-password");
    expect(parameters).not.toContain("synthetic-api-key");
    expect(parameters).not.toContain("synthetic-recovery");
    expect(String(updateCall?.[0])).toContain("domain_id = NULL");

    const reencrypted = decryptVaultValue({
      keyVersion: parameters[2] as number,
      nonce: parameters[3] as string,
      ciphertext: parameters[4] as string,
      tag: parameters[5] as string,
    }, { recordType: "credential", recordId: credentialId, clientId: replacementClientId });
    expect(reencrypted).toEqual(originalSecrets);
    expect(String(databaseQuery.mock.calls.at(-1)?.[0])).toContain("DELETE FROM clients");
  });
});
