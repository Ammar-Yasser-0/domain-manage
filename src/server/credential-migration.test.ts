import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const migration = readFileSync(fileURLToPath(new URL("../../migrations/003_clients_credential_vault.sql", import.meta.url)), "utf8");

describe("client and credential migration", () => {
  it("adds the client relationship without rewriting existing domain or renewal rows", () => {
    expect(migration).toContain("ADD COLUMN IF NOT EXISTS client_id UUID REFERENCES clients(id) ON DELETE SET NULL");
    expect(migration).not.toMatch(/\b(DROP|TRUNCATE|DELETE FROM)\b/i);
    expect(migration).not.toMatch(/ON DELETE CASCADE/i);
    expect(migration).not.toContain("renewal_history");
  });

  it("keeps credentials encrypted and preserves them when clients or domains are removed", () => {
    expect(migration).toContain("encrypted_payload TEXT NOT NULL");
    expect(migration).toContain("client_id UUID NOT NULL REFERENCES clients(id) ON DELETE RESTRICT");
    expect(migration).toContain("domain_id UUID REFERENCES domains(id) ON DELETE SET NULL");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS vault_sessions");
    expect(migration).toContain("AND private_notes_ciphertext IS NOT NULL");
  });
});
