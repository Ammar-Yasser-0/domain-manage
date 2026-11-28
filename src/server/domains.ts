import type {
  DomainMutationResponse,
  DomainDeletionPlan,
  DomainRecord,
  RenewalMutationResponse,
  RenewalRecord,
} from "../types/domain";
import { ApiError } from "./http.js";
import { getSql } from "./db.js";

interface DbDomain {
  id: string;
  domain_name: string;
  expiration_date: string | Date;
  created_at: string | Date;
  updated_at: string | Date;
  client_id?: string | null;
  client_name?: string | null;
  credential_count?: number | string;
  renewal_history_count?: number | string;
}

interface DbRenewal {
  id: string;
  domain_id: string;
  previous_expiration_date: string | Date;
  renewed_expiration_date: string | Date;
  renewal_years: number;
  renewed_at: string | Date;
}

interface DbRenewalMutation extends DbDomain {
  renewal_id: string;
  domain_id: string;
  previous_expiration_date: string | Date;
  renewed_expiration_date: string | Date;
  renewal_years: number;
  renewed_at: string | Date;
}

export async function listDomains(clientId?: string): Promise<DomainRecord[]> {
  const filter = clientId ? " WHERE d.client_id = $1::uuid" : "";
  const rows = (await getSql().query(
    "SELECT d.id, d.domain_name, d.expiration_date, d.created_at, d.updated_at, " +
      "d.client_id, c.name AS client_name, " +
      "(SELECT count(*) FROM credentials cr WHERE cr.domain_id = d.id) AS credential_count, " +
      "(SELECT count(*) FROM renewal_history rh WHERE rh.domain_id = d.id) AS renewal_history_count " +
      "FROM domains d LEFT JOIN clients c ON c.id = d.client_id " +
      filter + " ORDER BY d.expiration_date ASC, d.domain_name ASC",
    clientId ? [clientId] : [],
  )) as DbDomain[];

  return rows.map(toDomain);
}

export async function createDomain(
  domainName: string,
  expirationDate: string,
  clientId: string | null = null,
): Promise<DomainMutationResponse> {
  await assertClientAssignment(clientId);
  try {
    const rows = (await getSql().query(
      "INSERT INTO domains (domain_name, expiration_date, client_id) " +
        "VALUES ($1, $2::date, $3::uuid) " +
        "RETURNING id, domain_name, expiration_date, created_at, updated_at, client_id",
      [domainName, expirationDate, clientId],
    )) as DbDomain[];

    return { item: toDomain(rows[0]) };
  } catch (error) {
    throwDatabaseConflict(error);
  }
}

export async function updateDomain(
  id: string,
  domainName: string,
  expirationDate: string,
  clientId?: string | null,
): Promise<DomainMutationResponse> {
  if (clientId !== undefined) await assertClientAssignment(clientId, id);
  try {
    const assignment = clientId === undefined
      ? "domain_name = $2, expiration_date = $3::date, updated_at = now()"
      : "domain_name = $2, expiration_date = $3::date, client_id = $4::uuid, updated_at = now()";
    const parameters = clientId === undefined
      ? [id, domainName, expirationDate]
      : [id, domainName, expirationDate, clientId];
    const rows = (await getSql().query(
      "UPDATE domains SET " + assignment + " WHERE id = $1::uuid " +
        "RETURNING id, domain_name, expiration_date, created_at, updated_at, client_id",
      parameters,
    )) as DbDomain[];

    if (rows.length === 0) {
      throw new ApiError(404, "DOMAIN_NOT_FOUND", "This domain no longer exists.");
    }

    return { item: toDomain(rows[0]) };
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }

    throwDatabaseConflict(error);
  }
}

export async function permanentlyDeleteDomain(id: string, plan: DomainDeletionPlan): Promise<void> {
  const sql = getSql();
  const queries = [
    sql.query("SELECT id FROM domains WHERE id = $1::uuid FOR UPDATE", [id]),
    sql.query("SELECT id FROM credentials WHERE domain_id = $1::uuid FOR UPDATE", [id]),
    sql.query("SELECT id FROM renewal_history WHERE domain_id = $1::uuid FOR UPDATE", [id]),
    sql.query(
      "SELECT 1 / CASE WHEN " +
        "(SELECT count(*) FROM domains WHERE id = $1::uuid) = 1 " +
        "AND (SELECT count(*) FROM credentials WHERE domain_id = $1::uuid) = $2::integer " +
        "AND (SELECT count(*) FROM renewal_history WHERE domain_id = $1::uuid) = $3::integer " +
        "THEN 1 ELSE 0 END AS snapshot_valid",
      [id, plan.expectedCredentialCount, plan.expectedRenewalHistoryCount],
    ),
  ];

  if (plan.deleteCredentials) {
    queries.push(sql.query("DELETE FROM credentials WHERE domain_id = $1::uuid RETURNING id", [id]));
  }
  queries.push(sql.query("DELETE FROM domains WHERE id = $1::uuid RETURNING id", [id]));

  try {
    const results = await sql.transaction(queries);
    const domainLockRows = results[0] as Array<{ id: string }>;
    if (!domainLockRows?.some((row) => row.id === id)) {
      throw new ApiError(404, "DOMAIN_NOT_FOUND", "This domain no longer exists.");
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    const code = databaseErrorCode(error);
    if (code === "22012") {
      const existing = await sql.query("SELECT id FROM domains WHERE id = $1::uuid", [id]) as Array<{ id: string }>;
      if (!existing[0]) throw new ApiError(404, "DOMAIN_NOT_FOUND", "This domain no longer exists.");
      throw new ApiError(409, "DOMAIN_DEPENDENCIES_CHANGED", "Associated records changed. Reload and review the deletion details.");
    }
    if (code === "23503" || code === "40P01") {
      throw new ApiError(409, "DOMAIN_DEPENDENCIES_CHANGED", "Associated records changed. Reload and review the deletion details.");
    }
    throw error;
  }
}

export async function renewDomain(
  id: string,
  years: number,
): Promise<RenewalMutationResponse> {
  const rows = (await getSql().query(RENEW_DOMAIN_SQL, [id, years])) as
    | DbRenewalMutation[]
    | undefined;

  if (!rows || rows.length === 0) {
    const existing = (await getSql().query(
      "SELECT id FROM domains WHERE id = $1::uuid",
      [id],
    )) as Array<{ id: string }>;

    if (existing.length === 0) {
      throw new ApiError(404, "DOMAIN_NOT_FOUND", "This domain no longer exists.");
    }

    throw new ApiError(
      422,
      "RENEWAL_DATE_OUT_OF_RANGE",
      "This renewal would exceed the supported calendar date range.",
    );
  }

  const row = rows[0];
  const domain = toDomain(row);

  return {
    item: domain,
    renewal: {
      id: row.renewal_id,
      domainId: row.domain_id,
      previousExpirationDate: toDateOnly(row.previous_expiration_date),
      renewedExpirationDate: toDateOnly(row.renewed_expiration_date),
      renewalYears: Number(row.renewal_years),
      renewedAt: toIsoTimestamp(row.renewed_at),
    },
  };
}

export async function listRenewalHistory(id: string): Promise<RenewalRecord[]> {
  const rows = (await getSql().query(
    "SELECT d.id AS domain_id, h.id, h.previous_expiration_date, " +
      "h.renewed_expiration_date, h.renewal_years, h.renewed_at " +
      "FROM domains AS d LEFT JOIN renewal_history AS h ON h.domain_id = d.id " +
      "WHERE d.id = $1::uuid ORDER BY h.renewed_at DESC NULLS LAST",
    [id],
  )) as Array<DbRenewal & { domain_id: string }>;

  if (rows.length === 0) {
    throw new ApiError(404, "DOMAIN_NOT_FOUND", "This domain no longer exists.");
  }

  return rows
    .filter((row) => Boolean(row.id))
    .map((row) => ({
      id: row.id,
      domainId: row.domain_id,
      previousExpirationDate: toDateOnly(row.previous_expiration_date),
      renewedExpirationDate: toDateOnly(row.renewed_expiration_date),
      renewalYears: Number(row.renewal_years),
      renewedAt: toIsoTimestamp(row.renewed_at),
    }));
}

export function toDomain(row: DbDomain): DomainRecord {
  return {
    id: row.id,
    domainName: row.domain_name,
    expirationDate: toDateOnly(row.expiration_date),
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
    clientId: row.client_id ?? null,
    clientName: row.client_name ?? null,
    credentialCount: Number(row.credential_count ?? 0),
    renewalHistoryCount: Number(row.renewal_history_count ?? 0),
  };
}

function databaseErrorCode(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
}

async function assertClientAssignment(clientId: string | null, existingDomainId?: string): Promise<void> {
  if (clientId === null) return;
  const rows = (await getSql().query(
    "SELECT id FROM clients WHERE id = $1::uuid AND archived_at IS NULL",
    [clientId],
  )) as Array<{ id: string }>;
  if (rows[0]) return;
  if (existingDomainId) {
    const currentAssignment = (await getSql().query(
      "SELECT id FROM domains WHERE id = $1::uuid AND client_id = $2::uuid",
      [existingDomainId, clientId],
    )) as Array<{ id: string }>;
    if (currentAssignment[0]) return;
  }
  throw new ApiError(422, "INVALID_CLIENT", "Choose an active client.");
}

function toDateOnly(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

function toIsoTimestamp(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function throwDatabaseConflict(error: unknown): never {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String(error.code)
      : "";

  if (code === "23505") {
    throw new ApiError(
      409,
      "DOMAIN_EXISTS",
      "A domain with this name already exists.",
    );
  }

  throw error;
}

const RENEW_DOMAIN_SQL = [
  "WITH current_domain AS MATERIALIZED (",
  "  SELECT id, expiration_date, client_id FROM domains WHERE id = $1::uuid FOR UPDATE",
  "), updated AS (",
  "  UPDATE domains AS d",
  "  SET expiration_date = (current_domain.expiration_date +",
  "    make_interval(years => $2::integer))::date, updated_at = now()",
  "  FROM current_domain",
  "  WHERE d.id = current_domain.id AND",
  "    (current_domain.expiration_date + make_interval(years => $2::integer))::date",
  "      <= DATE '9999-12-31'",
  "  RETURNING d.id, d.domain_name, d.expiration_date, d.created_at,",
  "    d.updated_at, d.client_id",
  "), history AS (",
  "  INSERT INTO renewal_history",
  "    (domain_id, previous_expiration_date, renewed_expiration_date, renewal_years)",
  "  SELECT updated.id, current_domain.expiration_date, updated.expiration_date,",
  "    $2::smallint FROM updated JOIN current_domain",
  "    ON current_domain.id = updated.id",
  "  RETURNING id, domain_id, previous_expiration_date,",
  "    renewed_expiration_date, renewal_years, renewed_at",
  ")",
  "SELECT updated.id, updated.domain_name, updated.expiration_date,",
  "  updated.created_at, updated.updated_at, updated.client_id, c.name AS client_name, history.id AS renewal_id,",
  "  history.domain_id, history.previous_expiration_date,",
  "  history.renewed_expiration_date, history.renewal_years, history.renewed_at",
  "FROM updated JOIN history ON history.domain_id = updated.id",
  "LEFT JOIN clients c ON c.id = updated.client_id",
].join("\n");
