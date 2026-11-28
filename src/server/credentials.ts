import type {
  CredentialInput,
  CredentialRecord,
  CredentialSecrets,
  CredentialCategory,
  CredentialSecretField,
  CredentialSecretPresence,
} from "../types/credential";
import { ApiError } from "./http.js";
import { getSql } from "./db.js";
import { decryptVaultValue, encryptVaultValue } from "./vault-crypto.js";

interface DbCredential {
  id: string;
  client_id: string;
  client_name: string;
  domain_id: string | null;
  domain_name: string | null;
  name: string;
  category: CredentialCategory;
  provider: string;
  login_url: string;
  expiration_date: string | Date | null;
  public_custom_fields: Array<{ name: string; value: string }> | string;
  encryption_key_version: number;
  encryption_nonce: string;
  encrypted_payload: string;
  encryption_tag: string;
  archived_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
}

export interface CredentialListFilters {
  search?: string;
  clientId?: string;
  domainId?: string;
  category?: string;
  archived?: "active" | "archived" | "all";
}

export async function listCredentials(filters: CredentialListFilters = {}): Promise<CredentialRecord[]> {
  const conditions: string[] = [];
  const values: unknown[] = [];
  const add = (condition: (index: number) => string, value: unknown) => {
    values.push(value);
    conditions.push(condition(values.length));
  };
  if (filters.search?.trim()) {
    add((n) => `(position($${n} in lower(cr.name)) > 0 OR position($${n} in lower(cr.provider)) > 0 OR position($${n} in lower(c.name)) > 0 OR position($${n} in lower(d.domain_name)) > 0)`,
      filters.search.trim().toLocaleLowerCase());
  }
  if (filters.clientId) add((n) => `cr.client_id = $${n}::uuid`, filters.clientId);
  if (filters.domainId) add((n) => `cr.domain_id = $${n}::uuid`, filters.domainId);
  if (filters.category) add((n) => `cr.category = $${n}`, filters.category);
  if (filters.archived === "active") conditions.push("cr.archived_at IS NULL");
  if (filters.archived === "archived") conditions.push("cr.archived_at IS NOT NULL");

  const rows = (await getSql().query(
    credentialSelect(false) + (conditions.length ? " WHERE " + conditions.join(" AND ") : "") +
      " ORDER BY cr.archived_at NULLS FIRST, cr.updated_at DESC, lower(cr.name)",
    values,
  )) as DbCredential[];
  return rows.map(toCredential);
}

export async function createCredential(input: CredentialInput): Promise<CredentialRecord> {
  await assertCredentialRelations(input.clientId, input.domainId);
  const idRows = (await getSql().query("SELECT gen_random_uuid()::text AS id")) as Array<{ id: string }>;
  const id = idRows[0]?.id;
  if (!id) throw new ApiError(503, "DATABASE_UNAVAILABLE", "The database is temporarily unavailable.");
  const envelope = encryptInput(input, id);
  const publicFields = input.customFields.filter((field) => !field.confidential).map(({ name, value }) => ({ name, value }));
  const rows = (await getSql().query(
    "WITH saved AS (INSERT INTO credentials (id, client_id, domain_id, name, category, provider, login_url, expiration_date, " +
      "public_custom_fields, encryption_key_version, encryption_nonce, encrypted_payload, encryption_tag) " +
      "VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8::date, $9::jsonb, $10, $11, $12, $13) " +
      "RETURNING id, client_id), event AS (INSERT INTO credential_activity_log (credential_id, client_id, event_type) " +
      "SELECT id, client_id, 'credential.created' FROM saved RETURNING id) SELECT id FROM saved",
    [id, input.clientId, input.domainId, input.name, input.category, input.provider, input.loginUrl,
      input.expirationDate, JSON.stringify(publicFields), envelope.keyVersion, envelope.nonce,
      envelope.ciphertext, envelope.tag],
  )) as Array<{ id: string }>;
  if (!rows[0]) throw new ApiError(503, "DATABASE_UNAVAILABLE", "The credential could not be saved.");
  return getCredential(id);
}

export async function updateCredential(id: string, input: CredentialInput): Promise<CredentialRecord> {
  const currentRows = (await getSql().query(credentialSelect(true) + " WHERE cr.id = $1::uuid", [id])) as DbCredential[];
  const currentRow = currentRows[0];
  if (!currentRow) throw new ApiError(404, "CREDENTIAL_NOT_FOUND", "This credential no longer exists.");

  await assertCredentialRelations(input.clientId, input.domainId);
  const currentSecrets = decryptCredentialSecrets(currentRow);
  const nextSecrets = mergeCredentialSecrets(currentSecrets, input);
  const envelope = encryptVaultValue(nextSecrets, { recordType: "credential", recordId: id, clientId: input.clientId });
  const publicFields = input.customFields.filter((field) => !field.confidential).map(({ name, value }) => ({ name, value }));
  const rows = (await getSql().query(
    "WITH saved AS (UPDATE credentials SET client_id = $2::uuid, domain_id = $3::uuid, name = $4, category = $5, " +
      "provider = $6, login_url = $7, expiration_date = $8::date, public_custom_fields = $9::jsonb, " +
      "encryption_key_version = $10, encryption_nonce = $11, encrypted_payload = $12, encryption_tag = $13, " +
      "updated_at = now() WHERE id = $1::uuid AND encryption_key_version = $14 AND encryption_nonce = $15 " +
      "AND encrypted_payload = $16 AND encryption_tag = $17 RETURNING id, client_id), event AS (" +
      "INSERT INTO credential_activity_log (credential_id, client_id, event_type) " +
      "SELECT id, client_id, 'credential.updated' FROM saved RETURNING id) SELECT id FROM saved",
    [id, input.clientId, input.domainId, input.name, input.category, input.provider, input.loginUrl,
      input.expirationDate, JSON.stringify(publicFields), envelope.keyVersion, envelope.nonce,
      envelope.ciphertext, envelope.tag, currentRow.encryption_key_version, currentRow.encryption_nonce,
      currentRow.encrypted_payload, currentRow.encryption_tag],
  )) as Array<{ id: string }>;
  if (!rows[0]) {
    const exists = (await getSql().query("SELECT id FROM credentials WHERE id = $1::uuid", [id])) as Array<{ id: string }>;
    if (!exists[0]) throw new ApiError(404, "CREDENTIAL_NOT_FOUND", "This credential no longer exists.");
    throw new ApiError(409, "CREDENTIAL_CHANGED", "This credential changed while you were editing it. Reload and try again.");
  }
  return getCredential(id);
}

export async function getCredential(id: string): Promise<CredentialRecord> {
  const rows = (await getSql().query(credentialSelect(false) + " WHERE cr.id = $1::uuid", [id])) as DbCredential[];
  if (!rows[0]) throw new ApiError(404, "CREDENTIAL_NOT_FOUND", "This credential no longer exists.");
  return toCredential(rows[0]);
}

export async function getCredentialSecrets(id: string): Promise<{ item: CredentialRecord; secrets: CredentialSecrets }> {
  const rows = (await getSql().query(credentialSelect(true) + " WHERE cr.id = $1::uuid", [id])) as DbCredential[];
  const row = rows[0];
  if (!row) throw new ApiError(404, "CREDENTIAL_NOT_FOUND", "This credential no longer exists.");
  if (row.archived_at) throw new ApiError(409, "CREDENTIAL_ARCHIVED", "Restore this credential before viewing its secret.");
  const secrets = decryptCredentialSecrets(row);
  await logCredentialActivity(id, row.client_id, "credential.secret_accessed");
  return { item: toCredential(row), secrets };
}

export async function getCredentialSecretPresence(id: string): Promise<CredentialSecretPresence> {
  const rows = (await getSql().query(credentialSelect(true) + " WHERE cr.id = $1::uuid", [id])) as DbCredential[];
  const row = rows[0];
  if (!row) throw new ApiError(404, "CREDENTIAL_NOT_FOUND", "This credential no longer exists.");
  if (row.archived_at) throw new ApiError(409, "CREDENTIAL_ARCHIVED", "Restore this credential before editing it.");
  const secrets = decryptCredentialSecrets(row);
  return {
    username: secrets.username.length > 0,
    password: secrets.password.length > 0,
    apiKey: secrets.apiKey.length > 0,
    accessToken: secrets.accessToken.length > 0,
    clientIdValue: secrets.clientIdValue.length > 0,
    clientSecret: secrets.clientSecret.length > 0,
    confidentialNotes: secrets.confidentialNotes.length > 0,
    confidentialCustomFieldNames: secrets.confidentialCustomFields
      .filter((field) => field.value.length > 0)
      .map((field) => field.name),
  };
}

export async function getCredentialSecretField(id: string, field: CredentialSecretField): Promise<string> {
  const rows = (await getSql().query(credentialSelect(true) + " WHERE cr.id = $1::uuid", [id])) as DbCredential[];
  const row = rows[0];
  if (!row) throw new ApiError(404, "CREDENTIAL_NOT_FOUND", "This credential no longer exists.");
  if (row.archived_at) throw new ApiError(409, "CREDENTIAL_ARCHIVED", "Restore this credential before viewing its secret.");
  const secrets = decryptCredentialSecrets(row);
  await logCredentialActivity(id, row.client_id, "credential.secret_accessed");
  return secrets[field];
}

export async function setCredentialArchived(id: string, archived: boolean): Promise<CredentialRecord> {
  const eventType = archived ? "credential.archived" : "credential.restored";
  const rows = (await getSql().query(
    "WITH saved AS (UPDATE credentials SET archived_at = " + (archived ? "now()" : "NULL") +
      ", updated_at = now() WHERE id = $1::uuid RETURNING id, client_id), event AS (" +
      "INSERT INTO credential_activity_log (credential_id, client_id, event_type) " +
      "SELECT id, client_id, $2 FROM saved RETURNING id) SELECT id, client_id FROM saved",
    [id, eventType],
  )) as Array<{ id: string; client_id: string }>;
  if (!rows[0]) throw new ApiError(404, "CREDENTIAL_NOT_FOUND", "This credential no longer exists.");
  return getCredential(id);
}

export async function permanentlyDeleteCredential(id: string): Promise<void> {
  const rows = (await getSql().query(
    "DELETE FROM credentials WHERE id = $1::uuid RETURNING id",
    [id],
  )) as Array<{ id: string }>;
  if (!rows[0]) throw new ApiError(404, "CREDENTIAL_NOT_FOUND", "This credential no longer exists.");
}

async function assertCredentialRelations(clientId: string, domainId: string | null): Promise<void> {
  const clientRows = (await getSql().query(
    "SELECT id FROM clients WHERE id = $1::uuid AND archived_at IS NULL",
    [clientId],
  )) as Array<{ id: string }>;
  if (!clientRows[0]) throw new ApiError(422, "INVALID_CLIENT", "Choose an active client.");
  if (domainId) {
    const domainRows = (await getSql().query(
      "SELECT id FROM domains WHERE id = $1::uuid AND client_id = $2::uuid",
      [domainId, clientId],
    )) as Array<{ id: string }>;
    if (!domainRows[0]) throw new ApiError(422, "INVALID_DOMAIN", "Choose a domain assigned to this client.");
  }
}

function decryptCredentialSecrets(row: DbCredential): CredentialSecrets {
  return decryptVaultValue<CredentialSecrets>(
    { keyVersion: Number(row.encryption_key_version), nonce: row.encryption_nonce,
      ciphertext: row.encrypted_payload, tag: row.encryption_tag },
    { recordType: "credential", recordId: row.id, clientId: row.client_id },
  );
}

function encryptInput(input: CredentialInput, id: string) {
  const secrets: CredentialSecrets = {
    username: input.username,
    password: input.password,
    apiKey: input.apiKey,
    accessToken: input.accessToken,
    clientIdValue: input.clientIdValue,
    clientSecret: input.clientSecret,
    confidentialNotes: input.confidentialNotes,
    confidentialCustomFields: input.customFields
      .filter((field) => field.confidential)
      .map(({ name, value }) => ({ name, value })),
  };
  return encryptVaultValue(secrets, { recordType: "credential", recordId: id, clientId: input.clientId });
}

function mergeCredentialSecrets(current: CredentialSecrets, input: CredentialInput): CredentialSecrets {
  const clearFields = new Set(input.clearConfidentialFields ?? []);
  const secretFieldNames: CredentialSecretField[] = [
    "username", "password", "apiKey", "accessToken", "clientIdValue", "clientSecret", "confidentialNotes",
  ];
  const next = { ...current };

  for (const field of secretFieldNames) {
    const replacement = input[field];
    if (clearFields.has(field) && replacement.length > 0) {
      throw new ApiError(422, "VALIDATION_ERROR", "Replace or clear a confidential field, not both.", { field });
    }
    if (clearFields.has(field)) next[field] = "";
    else if (replacement.length > 0) next[field] = replacement;
  }

  const clearCustomFields = new Set((input.clearCustomFields ?? []).map(normalizeCustomFieldName));
  const customFields = current.confidentialCustomFields
    .filter((field) => !clearCustomFields.has(normalizeCustomFieldName(field.name)))
    .map((field) => ({ ...field }));

  for (const field of input.customFields.filter((candidate) => candidate.confidential)) {
    const normalizedName = normalizeCustomFieldName(field.name);
    const currentIndex = customFields.findIndex((candidate) => normalizeCustomFieldName(candidate.name) === normalizedName);
    if (currentIndex >= 0) {
      if (field.value.length > 0) customFields[currentIndex] = { name: field.name, value: field.value };
      continue;
    }
    if (field.value.length > 0) customFields.push({ name: field.name, value: field.value });
  }

  const confidentialNames = new Set(customFields.map((field) => normalizeCustomFieldName(field.name)));
  if (input.customFields.some((field) => !field.confidential && confidentialNames.has(normalizeCustomFieldName(field.name)))) {
    throw new ApiError(422, "VALIDATION_ERROR", "Clear the saved confidential custom field before using the same name for public data.", { field: "customFields" });
  }

  next.confidentialCustomFields = customFields;
  return next;
}

function normalizeCustomFieldName(name: string): string {
  return name.toLocaleLowerCase();
}

async function logCredentialActivity(
  credentialId: string,
  clientId: string,
  eventType: "credential.created" | "credential.updated" | "credential.secret_accessed" | "credential.archived" | "credential.restored",
): Promise<void> {
  await getSql().query(
    "INSERT INTO credential_activity_log (credential_id, client_id, event_type) VALUES ($1::uuid, $2::uuid, $3)",
    [credentialId, clientId, eventType],
  );
}

function credentialSelect(includeEnvelope: boolean): string {
  return "SELECT cr.id, cr.client_id, c.name AS client_name, cr.domain_id, d.domain_name, cr.name, " +
    "cr.category, cr.provider, cr.login_url, cr.expiration_date, cr.public_custom_fields, " +
    (includeEnvelope ? "cr.encryption_key_version, cr.encryption_nonce, cr.encrypted_payload, cr.encryption_tag, " : "") +
    "cr.archived_at, cr.created_at, cr.updated_at FROM credentials cr " +
    "JOIN clients c ON c.id = cr.client_id LEFT JOIN domains d ON d.id = cr.domain_id";
}

function toCredential(row: DbCredential): CredentialRecord {
  let publicFields: Array<{ name: string; value: string }> = [];
  try {
    publicFields = typeof row.public_custom_fields === "string"
      ? JSON.parse(row.public_custom_fields) as Array<{ name: string; value: string }>
      : row.public_custom_fields;
  } catch {
    publicFields = [];
  }
  return {
    id: row.id,
    clientId: row.client_id,
    clientName: row.client_name,
    domainId: row.domain_id,
    domainName: row.domain_name,
    name: row.name,
    category: row.category,
    provider: row.provider,
    loginUrl: row.login_url,
    expirationDate: row.expiration_date === null ? null : toDateOnly(row.expiration_date),
    publicCustomFields: publicFields,
    archivedAt: row.archived_at ? toIsoTimestamp(row.archived_at) : null,
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
  };
}

function toDateOnly(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

function toIsoTimestamp(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

