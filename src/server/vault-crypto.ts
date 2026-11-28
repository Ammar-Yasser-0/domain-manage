import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { ApiError } from "./http.js";

const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

export interface EncryptionContext {
  recordType: "credential" | "client-private-notes";
  recordId: string;
  clientId: string;
}

export interface EncryptedEnvelope {
  keyVersion: number;
  nonce: string;
  ciphertext: string;
  tag: string;
}

interface Keyring {
  activeVersion: number;
  keys: Map<number, Buffer>;
}

export function hasEncryptionConfiguration(): boolean {
  try {
    getKeyring();
    return true;
  } catch {
    return false;
  }
}

export function encryptVaultValue(value: unknown, context: EncryptionContext): EncryptedEnvelope {
  const keyring = getKeyring();
  const key = keyring.keys.get(keyring.activeVersion);
  if (!key) {
    throw new ApiError(503, "VAULT_NOT_CONFIGURED", "Vault encryption is not configured.");
  }

  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(createAdditionalData(context, keyring.activeVersion));
  const plaintext = Buffer.from(JSON.stringify(value), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    keyVersion: keyring.activeVersion,
    nonce: nonce.toString("base64url"),
    ciphertext: ciphertext.toString("base64url"),
    tag: tag.toString("base64url"),
  };
}

export function decryptVaultValue<T>(
  envelope: EncryptedEnvelope,
  context: EncryptionContext,
): T {
  const key = getKeyring().keys.get(envelope.keyVersion);
  if (!key || !isCanonicalBase64Url(envelope.nonce, NONCE_BYTES) ||
      !isCanonicalBase64Url(envelope.tag, TAG_BYTES) || !isCanonicalBase64Url(envelope.ciphertext)) {
    throw new ApiError(500, "VAULT_CIPHERTEXT_INVALID", "The encrypted record could not be opened.");
  }

  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(envelope.nonce, "base64url"),
      { authTagLength: TAG_BYTES },
    );
    decipher.setAAD(createAdditionalData(context, envelope.keyVersion));
    decipher.setAuthTag(Buffer.from(envelope.tag, "base64url"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, "base64url")),
      decipher.final(),
    ]).toString("utf8");
    return JSON.parse(plaintext) as T;
  } catch {
    throw new ApiError(500, "VAULT_CIPHERTEXT_INVALID", "The encrypted record could not be opened.");
  }
}

export function getActiveEncryptionKeyVersion(): number {
  return getKeyring().activeVersion;
}

function getKeyring(): Keyring {
  const rawKeys = process.env.CREDENTIAL_ENCRYPTION_KEYS_JSON;
  const rawActiveVersion = process.env.CREDENTIAL_ENCRYPTION_ACTIVE_VERSION;
  const activeVersion = Number(rawActiveVersion);
  if (!rawKeys || !Number.isSafeInteger(activeVersion) || activeVersion < 1 || activeVersion > 32_767) {
    throw new ApiError(503, "VAULT_NOT_CONFIGURED", "Vault encryption is not configured.");
  }

  let decoded: unknown;
  try {
    decoded = JSON.parse(rawKeys) as unknown;
  } catch {
    throw new ApiError(503, "VAULT_NOT_CONFIGURED", "Vault encryption is not configured.");
  }
  if (typeof decoded !== "object" || decoded === null || Array.isArray(decoded)) {
    throw new ApiError(503, "VAULT_NOT_CONFIGURED", "Vault encryption is not configured.");
  }

  const keys = new Map<number, Buffer>();
  for (const [versionString, encodedKey] of Object.entries(decoded)) {
    const version = Number(versionString);
    if (!Number.isSafeInteger(version) || version < 1 || version > 32_767 ||
        typeof encodedKey !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(encodedKey)) {
      throw new ApiError(503, "VAULT_NOT_CONFIGURED", "Vault encryption is not configured.");
    }
    const key = Buffer.from(encodedKey, "base64url");
    if (key.byteLength !== KEY_BYTES || key.toString("base64url") !== encodedKey) {
      throw new ApiError(503, "VAULT_NOT_CONFIGURED", "Vault encryption is not configured.");
    }
    keys.set(version, key);
  }

  if (!keys.has(activeVersion)) {
    throw new ApiError(503, "VAULT_NOT_CONFIGURED", "Vault encryption is not configured.");
  }
  return { activeVersion, keys };
}

function createAdditionalData(context: EncryptionContext, keyVersion: number): Buffer {
  return Buffer.from(JSON.stringify([
    "domainflow-v1",
    context.recordType,
    context.recordId,
    context.clientId,
    keyVersion,
  ]), "utf8");
}

function isCanonicalBase64Url(value: string, exactBytes?: number): boolean {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return false;
  const decoded = Buffer.from(value, "base64url");
  return decoded.toString("base64url") === value &&
    (exactBytes === undefined || decoded.byteLength === exactBytes);
}
