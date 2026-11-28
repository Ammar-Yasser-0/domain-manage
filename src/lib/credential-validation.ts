import { isDateOnly } from "./domain-date.js";
import { isSafeWebUrl } from "./client-validation.js";
import {
  credentialCategories,
  credentialSecretFields,
  type CredentialCategory,
  type CredentialInput,
  type CredentialSecretField,
} from "../types/credential.js";

export type CredentialValidationResult =
  | { ok: true; value: CredentialInput }
  | { ok: false; field: string; message: string };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validateCredentialInput(input: unknown): CredentialValidationResult {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, field: "body", message: "Enter credential details." };
  }

  const body = input as Record<string, unknown>;
  const clientId = body.clientId;
  const domainId = body.domainId === undefined || body.domainId === null || body.domainId === ""
    ? null
    : body.domainId;
  if (typeof clientId !== "string" || !UUID_PATTERN.test(clientId)) {
    return { ok: false, field: "clientId", message: "Choose a client." };
  }
  if (domainId !== null && (typeof domainId !== "string" || !UUID_PATTERN.test(domainId))) {
    return { ok: false, field: "domainId", message: "Choose a valid domain." };
  }

  const name = text(body.name, 160);
  const provider = text(body.provider, 160);
  const loginUrl = text(body.loginUrl, 2048);
  const expirationDate = body.expirationDate === "" || body.expirationDate === undefined || body.expirationDate === null
    ? null
    : body.expirationDate;
  if (name === null || !name.trim() || provider === null || loginUrl === null) {
    return { ok: false, field: "name", message: "Enter a credential name and valid metadata." };
  }
  if (loginUrl && !isSafeWebUrl(loginUrl)) {
    return { ok: false, field: "loginUrl", message: "Use an HTTPS login URL without embedded credentials." };
  }
  if (expirationDate !== null && (typeof expirationDate !== "string" || !isDateOnly(expirationDate))) {
    return { ok: false, field: "expirationDate", message: "Enter a valid expiration date." };
  }
  if (typeof body.category !== "string" || !credentialCategories.includes(body.category as CredentialCategory)) {
    return { ok: false, field: "category", message: "Choose a credential category." };
  }

  const secretNames = ["username", "password", "apiKey", "accessToken", "clientIdValue", "clientSecret", "confidentialNotes"] as const;
  const secrets: Record<(typeof secretNames)[number], string> = {
    username: "",
    password: "",
    apiKey: "",
    accessToken: "",
    clientIdValue: "",
    clientSecret: "",
    confidentialNotes: "",
  };
  for (const field of secretNames) {
    const value = text(body[field], field === "confidentialNotes" ? 10_000 : 16_384);
    if (value === null) {
      return { ok: false, field, message: "A confidential field is too long." };
    }
    secrets[field] = value;
  }

  const rawClearFields = body.clearConfidentialFields ?? [];
  if (!Array.isArray(rawClearFields) || rawClearFields.length > credentialSecretFields.length) {
    return { ok: false, field: "clearConfidentialFields", message: "Choose valid confidential fields to clear." };
  }
  const clearConfidentialFields: CredentialSecretField[] = [];
  for (const field of rawClearFields) {
    if (typeof field !== "string" || !credentialSecretFields.includes(field as CredentialSecretField) || clearConfidentialFields.includes(field as CredentialSecretField)) {
      return { ok: false, field: "clearConfidentialFields", message: "Choose valid confidential fields to clear." };
    }
    clearConfidentialFields.push(field as CredentialSecretField);
  }

  const rawClearCustomFields = body.clearCustomFields ?? [];
  if (!Array.isArray(rawClearCustomFields) || rawClearCustomFields.length > 30) {
    return { ok: false, field: "clearCustomFields", message: "Choose valid custom fields to clear." };
  }
  const clearCustomFields: string[] = [];
  const clearedCustomNames = new Set<string>();
  for (const rawName of rawClearCustomFields) {
    const fieldName = text(rawName, 80)?.trim();
    if (!fieldName || clearedCustomNames.has(fieldName.toLocaleLowerCase())) {
      return { ok: false, field: "clearCustomFields", message: "Choose valid custom fields to clear." };
    }
    clearedCustomNames.add(fieldName.toLocaleLowerCase());
    clearCustomFields.push(fieldName);
  }

  const rawFields = body.customFields ?? [];
  if (!Array.isArray(rawFields) || rawFields.length > 30) {
    return { ok: false, field: "customFields", message: "Use no more than 30 custom fields." };
  }
  const customFields: CredentialInput["customFields"] = [];
  const names = new Set<string>();
  for (const rawField of rawFields) {
    if (typeof rawField !== "object" || rawField === null || Array.isArray(rawField)) {
      return { ok: false, field: "customFields", message: "Check the custom fields." };
    }
    const field = rawField as Record<string, unknown>;
    const fieldName = text(field.name, 80)?.trim();
    const value = text(field.value, 4000);
    if (!fieldName || value === null || typeof field.confidential !== "boolean") {
      return { ok: false, field: "customFields", message: "Each custom field needs a name, value, and confidentiality setting." };
    }
    const normalizedName = fieldName.toLocaleLowerCase();
    if (names.has(normalizedName)) {
      return { ok: false, field: "customFields", message: "Custom field names must be unique." };
    }
    names.add(normalizedName);
    customFields.push({ name: fieldName, value, confidential: field.confidential });
  }

  return {
    ok: true,
    value: {
      clientId,
      domainId: domainId as string | null,
      name: name.trim(),
      category: body.category as CredentialCategory,
      provider: provider.trim(),
      loginUrl: loginUrl.trim(),
      expirationDate: expirationDate as string | null,
      ...secrets,
      customFields,
      clearConfidentialFields,
      clearCustomFields,
    },
  };
}

function text(value: unknown, maxLength: number): string | null {
  if (value === undefined || value === null) return "";
  return typeof value === "string" && value.length <= maxLength ? value : null;
}
