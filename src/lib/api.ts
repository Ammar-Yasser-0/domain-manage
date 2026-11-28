import type {
  DomainDeletionPlan,
  DomainInput,
  DomainMutationResponse,
  DomainsResponse,
  RenewalHistoryResponse,
  RenewalMutationResponse,
} from "../types/domain";
import type { ClientDeletionPlan, ClientInput, ClientRecord, ClientPrivateNotes } from "../types/client";
import type { CredentialInput, CredentialRecord, CredentialSecretPresence, CredentialSecrets } from "../types/credential";

interface ApiErrorBody {
  error?: {
    code?: string;
    message?: string;
    details?: unknown;
  };
}

export interface SessionStatus {
  configured: boolean;
  authenticated: boolean;
}

export interface VaultStatus {
  configured: boolean;
  unlocked: boolean;
}

export interface ClientListFilters {
  search?: string;
  status?: "all" | "active" | "inactive";
  archived?: "active" | "archived" | "all";
}

export interface CredentialListFilters {
  search?: string;
  clientId?: string;
  domainId?: string;
  category?: string;
  archived?: "active" | "archived" | "all";
}

export class ApiClientError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code = "REQUEST_FAILED",
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

async function request<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);

  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(path, {
    ...init,
    headers,
    cache: "no-store",
    credentials: "same-origin",
  });
  const payload = response.status === 204
    ? undefined
    : await response.json().catch(() => undefined);

  if (!response.ok) {
    const error = (payload as ApiErrorBody | undefined)?.error;
    notifyExpiredSession(path, response.status);

    throw new ApiClientError(
      error?.message ?? "The request could not be completed. Please try again.",
      response.status,
      error?.code,
    );
  }

  if (response.status !== 204 && payload === undefined) {
    throw new ApiClientError(
      "The server returned an unexpected response.",
      response.status,
      "INVALID_RESPONSE",
    );
  }

  return payload as T;
}

export async function downloadDomainsCsv(): Promise<Blob> {
  const path = "/api/exports/domains";
  const response = await fetch(path, {
    cache: "no-store",
    credentials: "same-origin",
  });

  if (!response.ok) {
    const payload = (await response.json().catch(() => undefined)) as ApiErrorBody | undefined;
    const error = payload?.error;
    notifyExpiredSession(path, response.status);
    throw new ApiClientError(
      error?.message ?? "The export could not be downloaded. Please try again.",
      response.status,
      error?.code,
    );
  }

  return response.blob();
}

function notifyExpiredSession(path: string, status: number): void {
  if (
    status === 401 &&
    !path.startsWith("/api/auth/") &&
    typeof window !== "undefined"
  ) {
    window.dispatchEvent(new CustomEvent("domainflow:auth-expired"));
  }
}

export function getSessionStatus(): Promise<SessionStatus> {
  return request("/api/auth/session");
}

export function login(password: string): Promise<{ authenticated: true }> {
  return request("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ password }),
  });
}

export function logout(): Promise<{ authenticated: false }> {
  return request("/api/auth/logout", { method: "POST" });
}

export function getDomains(clientId?: string): Promise<DomainsResponse> {
  return request("/api/domains" + (clientId ? "?clientId=" + encodeURIComponent(clientId) : ""));
}

export function createDomain(
  input: DomainInput,
): Promise<DomainMutationResponse> {
  return request("/api/domains", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateDomain(
  id: string,
  input: DomainInput,
): Promise<DomainMutationResponse> {
  return request("/api/domains/" + encodeURIComponent(id), {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function deleteDomain(id: string, plan: DomainDeletionPlan): Promise<void> {
  return request("/api/domains/" + encodeURIComponent(id), {
    method: "DELETE",
    body: JSON.stringify(plan),
  });
}

export function renewDomain(
  id: string,
  years: number,
): Promise<RenewalMutationResponse> {
  return request("/api/domains/" + encodeURIComponent(id) + "/renew", {
    method: "POST",
    body: JSON.stringify({ years }),
  });
}

export function getRenewalHistory(
  id: string,
): Promise<RenewalHistoryResponse> {
  return request("/api/domains/" + encodeURIComponent(id) + "/history");
}

export function getVaultStatus(): Promise<VaultStatus> {
  return request("/api/vault/session");
}

export function unlockVault(password: string): Promise<{ unlocked: true }> {
  return request("/api/vault/unlock", { method: "POST", body: JSON.stringify({ password }) });
}

export function lockVault(): Promise<{ unlocked: false }> {
  return request("/api/vault/lock", { method: "POST" });
}

export function recordVaultActivity(): Promise<{ unlocked: true }> {
  return request("/api/vault/activity", { method: "POST" });
}

export function getClients(filters: ClientListFilters = {}): Promise<{ items: ClientRecord[] }> {
  const params = new URLSearchParams();
  if (filters.search) params.set("search", filters.search);
  if (filters.status) params.set("status", filters.status);
  if (filters.archived) params.set("archived", filters.archived);
  const suffix = params.size ? "?" + params.toString() : "";
  return request("/api/clients" + suffix);
}

export function createClient(input: ClientInput): Promise<{ item: ClientRecord }> {
  return request("/api/clients", { method: "POST", body: JSON.stringify(input) });
}

export function updateClient(id: string, input: ClientInput): Promise<{ item: ClientRecord }> {
  return request("/api/clients/" + encodeURIComponent(id), { method: "PUT", body: JSON.stringify(input) });
}

export function setClientArchived(id: string, archived: boolean): Promise<{ item: ClientRecord }> {
  return request("/api/clients/" + encodeURIComponent(id), {
    method: "PATCH", body: JSON.stringify({ action: archived ? "archive" : "restore" }),
  });
}

export function permanentlyDeleteClient(id: string, plan: ClientDeletionPlan): Promise<void> {
  return request("/api/clients/" + encodeURIComponent(id), { method: "DELETE", body: JSON.stringify(plan) });
}

export function getClient(id: string): Promise<{ item: ClientRecord }> {
  return request("/api/clients/" + encodeURIComponent(id));
}

export function getClientPrivateNotes(id: string): Promise<ClientPrivateNotes> {
  return request("/api/clients/" + encodeURIComponent(id) + "/private-notes");
}

export function updateClientPrivateNotes(id: string, notes: string): Promise<{ saved: true }> {
  return request("/api/clients/" + encodeURIComponent(id) + "/private-notes", {
    method: "PUT", body: JSON.stringify({ notes }),
  });
}

export function getCredentials(filters: CredentialListFilters = {}): Promise<{ items: CredentialRecord[] }> {
  const params = new URLSearchParams();
  if (filters.search) params.set("search", filters.search);
  if (filters.clientId) params.set("clientId", filters.clientId);
  if (filters.domainId) params.set("domainId", filters.domainId);
  if (filters.category) params.set("category", filters.category);
  if (filters.archived) params.set("archived", filters.archived);
  const suffix = params.size ? "?" + params.toString() : "";
  return request("/api/credentials" + suffix);
}

export function createCredential(input: CredentialInput): Promise<{ item: CredentialRecord }> {
  return request("/api/credentials", { method: "POST", body: JSON.stringify(input) });
}

export function updateCredential(id: string, input: CredentialInput): Promise<{ item: CredentialRecord }> {
  return request("/api/credentials/" + encodeURIComponent(id), { method: "PUT", body: JSON.stringify(input) });
}

export function setCredentialArchived(id: string, archived: boolean): Promise<{ item: CredentialRecord }> {
  return request("/api/credentials/" + encodeURIComponent(id), {
    method: "PATCH", body: JSON.stringify({ action: archived ? "archive" : "restore" }),
  });
}

export function permanentlyDeleteCredential(id: string): Promise<void> {
  return request("/api/credentials/" + encodeURIComponent(id), { method: "DELETE" });
}

export function getCredentialSecrets(id: string): Promise<{ item: CredentialRecord; secrets: CredentialSecrets }> {
  return request("/api/credentials/" + encodeURIComponent(id) + "/secrets");
}

export function getCredentialSecretPresence(id: string): Promise<{ presence: CredentialSecretPresence }> {
  return request("/api/credentials/" + encodeURIComponent(id) + "/secrets?presence=1");
}

export function getCredentialSecretField(
  id: string,
  field: Exclude<keyof CredentialSecrets, "confidentialCustomFields">,
): Promise<{ value: string }> {
  return request("/api/credentials/" + encodeURIComponent(id) + "/secrets?field=" + encodeURIComponent(field));
}
