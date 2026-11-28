import type { ClientDeletionPlan, ClientInput, ClientPrivateNotes, ClientRecord, ClientStatus } from "../types/client";
import type { CredentialSecrets } from "../types/credential";
import { ApiError } from "./http.js";
import { getSql } from "./db.js";
import { decryptVaultValue, encryptVaultValue } from "./vault-crypto.js";

interface DbClient {
  id: string;
  name: string;
  contact_person: string;
  email: string;
  phone: string;
  website: string;
  status: ClientStatus;
  notes: string;
  private_notes_key_version?: number | null;
  private_notes_nonce?: string | null;
  private_notes_ciphertext?: string | null;
  private_notes_tag?: string | null;
  archived_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
  domain_count: number | string;
  credential_count: number | string;
  archived_credential_count: number | string;
  renewal_history_count: number | string;
}

export interface ClientListFilters {
  search?: string;
  status?: "all" | ClientStatus;
  archived?: "active" | "archived" | "all";
}

export async function listClients(filters: ClientListFilters = {}): Promise<ClientRecord[]> {
  const conditions: string[] = [];
  const values: unknown[] = [];
  if (filters.search?.trim()) {
    values.push(filters.search.trim().toLocaleLowerCase());
    conditions.push("(position($" + values.length + " in lower(c.name)) > 0 OR position($" + values.length + " in lower(c.contact_person)) > 0 OR position($" + values.length + " in lower(c.email)) > 0)");
  }
  if (filters.status && filters.status !== "all") {
    values.push(filters.status);
    conditions.push("c.status = $" + values.length);
  }
  if (filters.archived === "active") conditions.push("c.archived_at IS NULL");
  if (filters.archived === "archived") conditions.push("c.archived_at IS NOT NULL");

  const rows = (await getSql().query(
    "SELECT c.id, c.name, c.contact_person, c.email, c.phone, c.website, c.status, c.notes, " +
      "c.archived_at, c.created_at, c.updated_at, " +
      "(SELECT count(*) FROM domains d WHERE d.client_id = c.id) AS domain_count, " +
      "(SELECT count(*) FROM credentials cr WHERE cr.client_id = c.id AND cr.archived_at IS NULL) AS credential_count, " +
      "(SELECT count(*) FROM credentials cr WHERE cr.client_id = c.id AND cr.archived_at IS NOT NULL) AS archived_credential_count, " +
      "(SELECT count(*) FROM renewal_history rh JOIN domains d ON d.id = rh.domain_id WHERE d.client_id = c.id) AS renewal_history_count " +
      "FROM clients c " + (conditions.length ? "WHERE " + conditions.join(" AND ") + " " : "") +
      "ORDER BY c.archived_at NULLS FIRST, lower(c.name), c.created_at DESC",
    values,
  )) as DbClient[];
  return rows.map(toClient);
}

export async function getClient(id: string): Promise<ClientRecord> {
  const rows = (await getSql().query(
    "SELECT c.id, c.name, c.contact_person, c.email, c.phone, c.website, c.status, c.notes, " +
      "c.archived_at, c.created_at, c.updated_at, (SELECT count(*) FROM domains d WHERE d.client_id = c.id) AS domain_count, " +
      "(SELECT count(*) FROM credentials cr WHERE cr.client_id = c.id AND cr.archived_at IS NULL) AS credential_count, " +
      "(SELECT count(*) FROM credentials cr WHERE cr.client_id = c.id AND cr.archived_at IS NOT NULL) AS archived_credential_count, " +
      "(SELECT count(*) FROM renewal_history rh JOIN domains d ON d.id = rh.domain_id WHERE d.client_id = c.id) AS renewal_history_count " +
      "FROM clients c WHERE c.id = $1::uuid",
    [id],
  )) as DbClient[];
  if (!rows[0]) throw new ApiError(404, "CLIENT_NOT_FOUND", "This client no longer exists.");
  return toClient(rows[0]);
}

export async function createClient(input: ClientInput): Promise<ClientRecord> {
  const rows = (await getSql().query(
    "INSERT INTO clients (name, contact_person, email, phone, website, status, notes) " +
      "VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, name, contact_person, email, phone, website, status, notes, " +
      "archived_at, created_at, updated_at, 0::integer AS domain_count, 0::integer AS credential_count, " +
      "0::integer AS archived_credential_count, " +
      "0::integer AS renewal_history_count",
    [input.name, input.contactPerson, input.email, input.phone, input.website, input.status, input.notes],
  )) as DbClient[];
  return toClient(rows[0]);
}

export async function updateClient(id: string, input: ClientInput): Promise<ClientRecord> {
  const rows = (await getSql().query(
    "UPDATE clients SET name = $2, contact_person = $3, email = $4, phone = $5, website = $6, " +
      "status = $7, notes = $8, updated_at = now() WHERE id = $1::uuid " +
      "RETURNING id, name, contact_person, email, phone, website, status, notes, archived_at, created_at, updated_at, " +
      "(SELECT count(*) FROM domains d WHERE d.client_id = clients.id) AS domain_count, " +
      "(SELECT count(*) FROM credentials cr WHERE cr.client_id = clients.id AND cr.archived_at IS NULL) AS credential_count, " +
      "(SELECT count(*) FROM credentials cr WHERE cr.client_id = clients.id AND cr.archived_at IS NOT NULL) AS archived_credential_count, " +
      "(SELECT count(*) FROM renewal_history rh JOIN domains d ON d.id = rh.domain_id WHERE d.client_id = clients.id) AS renewal_history_count",
    [id, input.name, input.contactPerson, input.email, input.phone, input.website, input.status, input.notes],
  )) as DbClient[];
  if (!rows[0]) throw new ApiError(404, "CLIENT_NOT_FOUND", "This client no longer exists.");
  return toClient(rows[0]);
}

export async function setClientArchived(id: string, archived: boolean): Promise<ClientRecord> {
  const rows = (await getSql().query(
    "UPDATE clients SET archived_at = " + (archived ? "now()" : "NULL") +
      ", updated_at = now() WHERE id = $1::uuid " +
      "RETURNING id, name, contact_person, email, phone, website, status, notes, archived_at, created_at, updated_at, " +
      "(SELECT count(*) FROM domains d WHERE d.client_id = clients.id) AS domain_count, " +
      "(SELECT count(*) FROM credentials cr WHERE cr.client_id = clients.id AND cr.archived_at IS NULL) AS credential_count, " +
      "(SELECT count(*) FROM credentials cr WHERE cr.client_id = clients.id AND cr.archived_at IS NOT NULL) AS archived_credential_count, " +
      "(SELECT count(*) FROM renewal_history rh JOIN domains d ON d.id = rh.domain_id WHERE d.client_id = clients.id) AS renewal_history_count",
    [id],
  )) as DbClient[];
  if (!rows[0]) throw new ApiError(404, "CLIENT_NOT_FOUND", "This client no longer exists.");
  return toClient(rows[0]);
}

interface DbCredentialEnvelope {
  id: string;
  domain_id: string | null;
  encryption_key_version: number;
  encryption_nonce: string;
  encrypted_payload: string;
  encryption_tag: string;
}

export async function permanentlyDeleteClient(id: string, plan: ClientDeletionPlan): Promise<void> {
  const replacementClientId = plan.strategy === "keep-domains" && plan.expectedCredentialCount > 0
    ? plan.replacementClientId
    : undefined;
  if (plan.strategy === "keep-domains" && plan.expectedCredentialCount > 0 && !replacementClientId) {
    throw new ApiError(422, "CLIENT_REPLACEMENT_REQUIRED", "Choose an active client for the credentials, or explicitly choose to delete them.");
  }

  const sql = getSql();
  const preparedCredentials = replacementClientId
    ? await prepareCredentialReassignments(id, replacementClientId)
    : [];
  const clientIds = [id, ...(replacementClientId ? [replacementClientId] : [])].sort();
  const transactionQueries = [
    sql.query("SELECT id FROM clients WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE", [clientIds]),
    sql.query("SELECT id FROM domains WHERE client_id = $1::uuid FOR UPDATE", [id]),
    sql.query("SELECT id FROM credentials WHERE client_id = $1::uuid FOR UPDATE", [id]),
    sql.query("SELECT rh.id FROM renewal_history rh JOIN domains d ON d.id = rh.domain_id WHERE d.client_id = $1::uuid FOR UPDATE OF rh", [id]),
    sql.query(
      "SELECT 1 / CASE WHEN " +
        "(SELECT count(*) FROM clients WHERE id = $1::uuid) = 1 " +
        "AND (SELECT count(*) FROM domains WHERE client_id = $1::uuid) = $2::integer " +
        "AND (SELECT count(*) FROM credentials WHERE client_id = $1::uuid) = $3::integer " +
        "AND (SELECT count(*) FROM renewal_history rh JOIN domains d ON d.id = rh.domain_id WHERE d.client_id = $1::uuid) = $4::integer " +
        "AND ($5::uuid IS NULL OR EXISTS (SELECT 1 FROM clients WHERE id = $5::uuid AND status = 'active' AND archived_at IS NULL)) " +
        "THEN 1 ELSE 0 END AS snapshot_valid",
      [id, plan.expectedDomainCount, plan.expectedCredentialCount, plan.expectedRenewalHistoryCount, replacementClientId ?? null],
    ),
  ];

  if (replacementClientId) {
    for (const credential of preparedCredentials) {
      transactionQueries.push(sql.query(
        "UPDATE credentials SET client_id = $2::uuid, domain_id = NULL, encryption_key_version = $3, " +
          "encryption_nonce = $4, encrypted_payload = $5, encryption_tag = $6, updated_at = now() " +
          "WHERE id = $1::uuid AND client_id = $7::uuid AND domain_id IS NOT DISTINCT FROM $8::uuid " +
          "AND encryption_key_version = $9 AND encryption_nonce = $10 AND encrypted_payload = $11 AND encryption_tag = $12 " +
          "RETURNING id",
        [credential.id, replacementClientId, credential.next.keyVersion, credential.next.nonce,
          credential.next.ciphertext, credential.next.tag, id, credential.domainId,
          credential.current.encryption_key_version, credential.current.encryption_nonce,
          credential.current.encrypted_payload, credential.current.encryption_tag],
      ));
    }
  } else if (plan.strategy === "keep-domains-delete-credentials" || plan.strategy === "delete-associated-records") {
    transactionQueries.push(sql.query(
      "DELETE FROM credentials WHERE client_id = $1::uuid RETURNING id",
      [id],
    ));
  }

  if (plan.strategy === "delete-associated-records") {
    transactionQueries.push(sql.query(
      "DELETE FROM domains WHERE client_id = $1::uuid RETURNING id",
      [id],
    ));
  }

  transactionQueries.push(sql.query(
    "DELETE FROM clients WHERE id = $1::uuid RETURNING id",
    [id],
  ));

  try {
    const results = await sql.transaction(transactionQueries);
    const clientLockRows = results[0] as Array<{ id: string }>;
    if (!clientLockRows?.some((row) => row.id === id)) {
      throw new ApiError(404, "CLIENT_NOT_FOUND", "This client no longer exists.");
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    const code = databaseErrorCode(error);
    if (code === "22012") {
      const existing = await sql.query("SELECT id FROM clients WHERE id = $1::uuid", [id]) as Array<{ id: string }>;
      if (!existing[0]) throw new ApiError(404, "CLIENT_NOT_FOUND", "This client no longer exists.");
      throw new ApiError(409, "CLIENT_DEPENDENCIES_CHANGED", "Associated records changed or the replacement client is no longer active. Reload and try again.");
    }
    if (code === "23503" || code === "40P01") {
      throw new ApiError(409, "CLIENT_DEPENDENCIES_CHANGED", "Associated records changed or the replacement client is no longer active. Reload and try again.");
    }
    throw error;
  }
}

async function prepareCredentialReassignments(sourceClientId: string, targetClientId: string) {
  const rows = await getSql().query(
    "SELECT id, domain_id, encryption_key_version, encryption_nonce, encrypted_payload, encryption_tag " +
      "FROM credentials WHERE client_id = $1::uuid ORDER BY id",
    [sourceClientId],
  ) as DbCredentialEnvelope[];

  return rows.map((current) => {
    const secrets = decryptVaultValue<CredentialSecrets>(
      { keyVersion: Number(current.encryption_key_version), nonce: current.encryption_nonce,
        ciphertext: current.encrypted_payload, tag: current.encryption_tag },
      { recordType: "credential", recordId: current.id, clientId: sourceClientId },
    );
    return {
      id: current.id,
      domainId: current.domain_id,
      current,
      next: encryptVaultValue(secrets, { recordType: "credential", recordId: current.id, clientId: targetClientId }),
    };
  });
}

function databaseErrorCode(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
}

export async function getClientPrivateNotes(id: string): Promise<ClientPrivateNotes> {
  const rows = (await getSql().query(
    "SELECT id, private_notes_key_version, private_notes_nonce, private_notes_ciphertext, private_notes_tag " +
      "FROM clients WHERE id = $1::uuid",
    [id],
  )) as Array<Pick<DbClient, "id" | "private_notes_key_version" | "private_notes_nonce" | "private_notes_ciphertext" | "private_notes_tag">>;
  const row = rows[0];
  if (!row) throw new ApiError(404, "CLIENT_NOT_FOUND", "This client no longer exists.");
  if (!row.private_notes_key_version || !row.private_notes_nonce || !row.private_notes_ciphertext || !row.private_notes_tag) {
    await logClientActivity(id, "client.private_notes_accessed");
    return { notes: "" };
  }
  const notes = decryptVaultValue<{ notes: string }>(
    {
      keyVersion: Number(row.private_notes_key_version),
      nonce: row.private_notes_nonce,
      ciphertext: row.private_notes_ciphertext,
      tag: row.private_notes_tag,
    },
    { recordType: "client-private-notes", recordId: id, clientId: id },
  );
  await logClientActivity(id, "client.private_notes_accessed");
  return notes;
}

export async function updateClientPrivateNotes(id: string, notes: string): Promise<void> {
  const envelope = encryptVaultValue({ notes }, {
    recordType: "client-private-notes", recordId: id, clientId: id,
  });
  const rows = (await getSql().query(
    "WITH saved AS (UPDATE clients SET private_notes_key_version = $2, private_notes_nonce = $3, " +
      "private_notes_ciphertext = $4, private_notes_tag = $5, updated_at = now() " +
      "WHERE id = $1::uuid RETURNING id), event AS (" +
      "INSERT INTO credential_activity_log (client_id, event_type) SELECT id, 'client.private_notes_updated' FROM saved RETURNING id) " +
      "SELECT id FROM saved",
    [id, envelope.keyVersion, envelope.nonce, envelope.ciphertext, envelope.tag],
  )) as Array<{ id: string }>;
  if (!rows[0]) throw new ApiError(404, "CLIENT_NOT_FOUND", "This client no longer exists.");
}

export async function logClientActivity(
  clientId: string | null,
  eventType: "client.private_notes_accessed" | "client.private_notes_updated" | "vault.unlocked" | "vault.locked",
): Promise<void> {
  await getSql().query(
    "INSERT INTO credential_activity_log (client_id, event_type) VALUES ($1::uuid, $2)",
    [clientId, eventType],
  );
}

function toClient(row: DbClient): ClientRecord {
  return {
    id: row.id,
    name: row.name,
    contactPerson: row.contact_person,
    email: row.email,
    phone: row.phone,
    website: row.website,
    status: row.status,
    notes: row.notes,
    archivedAt: row.archived_at ? toIsoTimestamp(row.archived_at) : null,
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
    domainCount: Number(row.domain_count ?? 0),
    credentialCount: Number(row.credential_count ?? 0),
    archivedCredentialCount: Number(row.archived_credential_count ?? 0),
    renewalHistoryCount: Number(row.renewal_history_count ?? 0),
  };
}

function toIsoTimestamp(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

