import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Pool } from "@neondatabase/serverless";
import { decryptVaultValue, encryptVaultValue, type EncryptedEnvelope } from "../src/server/vault-crypto.js";
import { getActiveEncryptionKeyVersion } from "../src/server/vault-crypto.js";

interface CredentialRow extends EncryptedEnvelope { id: string; client_id: string }
interface ClientNotesRow extends EncryptedEnvelope { id: string }

async function main(): Promise<void> {
  const envPath = fileURLToPath(new URL("../.env", import.meta.url));
  if (existsSync(envPath)) process.loadEnvFile(envPath);
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required. No database was contacted.");
  const activeVersion = getActiveEncryptionKeyVersion();
  const pool = new Pool({ connectionString, max: 1 });
  const client = await pool.connect();
  let inTransaction = false;
  let credentialCount = 0;
  let notesCount = 0;
  try {
    await client.query("SELECT pg_advisory_lock(31876, 2049)");
    await client.query("BEGIN");
    inTransaction = true;
    const credentials = (await client.query(
      "SELECT id::text AS id, client_id::text AS client_id, encryption_key_version AS \"keyVersion\", " +
        "encryption_nonce AS nonce, encrypted_payload AS ciphertext, encryption_tag AS tag " +
        "FROM credentials WHERE encryption_key_version <> $1 FOR UPDATE",
      [activeVersion],
    )).rows as CredentialRow[];
    const notes = (await client.query(
      "SELECT id::text AS id, private_notes_key_version AS \"keyVersion\", private_notes_nonce AS nonce, " +
        "private_notes_ciphertext AS ciphertext, private_notes_tag AS tag FROM clients " +
        "WHERE private_notes_key_version IS NOT NULL AND private_notes_key_version <> $1 FOR UPDATE",
      [activeVersion],
    )).rows as ClientNotesRow[];
    if (credentials.length === 0 && notes.length === 0) {
      throw new Error("No encrypted records need rotation. Check that the new active key version is configured.");
    }

    for (const row of credentials) {
      const value = decryptVaultValue<unknown>(row, { recordType: "credential", recordId: row.id, clientId: row.client_id });
      const next = encryptVaultValue(value, { recordType: "credential", recordId: row.id, clientId: row.client_id });
      await client.query(
        "UPDATE credentials SET encryption_key_version = $2, encryption_nonce = $3, encrypted_payload = $4, " +
          "encryption_tag = $5, updated_at = now() WHERE id = $1::uuid",
        [row.id, next.keyVersion, next.nonce, next.ciphertext, next.tag],
      );
      credentialCount++;
    }
    for (const row of notes) {
      const value = decryptVaultValue<unknown>(row, { recordType: "client-private-notes", recordId: row.id, clientId: row.id });
      const next = encryptVaultValue(value, { recordType: "client-private-notes", recordId: row.id, clientId: row.id });
      await client.query(
        "UPDATE clients SET private_notes_key_version = $2, private_notes_nonce = $3, " +
          "private_notes_ciphertext = $4, private_notes_tag = $5, updated_at = now() WHERE id = $1::uuid",
        [row.id, next.keyVersion, next.nonce, next.ciphertext, next.tag],
      );
      notesCount++;
    }
    await client.query("COMMIT");
    inTransaction = false;
    console.log(`Rotated ${credentialCount} credential record(s) and ${notesCount} client-note record(s).`);
  } catch (error) {
    if (inTransaction) await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.query("SELECT pg_advisory_unlock(31876, 2049)").catch(() => undefined);
    client.release();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  const errorName = error instanceof Error ? error.name : "UnknownError";
  console.error("Vault key rotation failed; the transaction was rolled back.", { errorName });
  process.exitCode = 1;
});
