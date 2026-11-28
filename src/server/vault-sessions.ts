import { createHmac } from "node:crypto";
import { ApiError } from "./http.js";
import { getSql } from "./db.js";

const IDLE_SECONDS = 10 * 60;

export function vaultSessionKey(jti: string, sessionSecret: Buffer): string {
  return createHmac("sha256", sessionSecret).update("domainflow-vault-session:").update(jti).digest("hex");
}

export async function registerVaultSession(jti: string, sessionSecret: Buffer): Promise<void> {
  const key = vaultSessionKey(jti, sessionSecret);
  await getSql().query(
    "WITH cleanup AS (DELETE FROM vault_sessions WHERE expires_at <= now() OR revoked_at < now() - interval '1 day' RETURNING session_key), " +
      "session AS (INSERT INTO vault_sessions (session_key, expires_at) VALUES ($1, now() + ($2::integer * interval '1 second')) RETURNING session_key), " +
      "event AS (INSERT INTO credential_activity_log (event_type) SELECT 'vault.unlocked' FROM session RETURNING id) " +
      "SELECT session_key FROM session",
    [key, IDLE_SECONDS],
  );
}

export async function assertVaultSessionActive(jti: string, sessionSecret: Buffer): Promise<void> {
  const rows = (await getSql().query(
    "SELECT session_key FROM vault_sessions WHERE session_key = $1 AND revoked_at IS NULL AND expires_at > now()",
    [vaultSessionKey(jti, sessionSecret)],
  )) as Array<{ session_key: string }>;
  if (!rows[0]) throw new ApiError(423, "VAULT_LOCKED", "Unlock the vault to continue.");
}

export async function isVaultSessionActive(jti: string, sessionSecret: Buffer): Promise<boolean> {
  const rows = (await getSql().query(
    "SELECT session_key FROM vault_sessions WHERE session_key = $1 AND revoked_at IS NULL AND expires_at > now()",
    [vaultSessionKey(jti, sessionSecret)],
  )) as Array<{ session_key: string }>;
  return Boolean(rows[0]);
}

export async function touchVaultSession(jti: string, sessionSecret: Buffer): Promise<void> {
  const rows = (await getSql().query(
    "UPDATE vault_sessions SET last_activity_at = now(), expires_at = now() + ($2::integer * interval '1 second') " +
      "WHERE session_key = $1 AND revoked_at IS NULL AND expires_at > now() RETURNING session_key",
    [vaultSessionKey(jti, sessionSecret), IDLE_SECONDS],
  )) as Array<{ session_key: string }>;
  if (!rows[0]) throw new ApiError(423, "VAULT_LOCKED", "Unlock the vault to continue.");
}

export async function revokeVaultSession(jti: string, sessionSecret: Buffer): Promise<void> {
  await getSql().query(
    "WITH revoked AS (UPDATE vault_sessions SET revoked_at = now() WHERE session_key = $1 AND revoked_at IS NULL RETURNING session_key), " +
      "event AS (INSERT INTO credential_activity_log (event_type) SELECT 'vault.locked' FROM revoked RETURNING id) " +
      "SELECT session_key FROM revoked",
    [vaultSessionKey(jti, sessionSecret)],
  );
}

export async function revokeAllVaultSessions(): Promise<void> {
  await getSql().query(
    "WITH revoked AS (UPDATE vault_sessions SET revoked_at = now() WHERE revoked_at IS NULL RETURNING session_key), " +
      "event AS (INSERT INTO credential_activity_log (event_type) SELECT 'vault.locked' FROM revoked RETURNING id) " +
      "SELECT session_key FROM revoked",
  );
}
