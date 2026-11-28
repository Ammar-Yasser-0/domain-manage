import { isUuid } from "../../src/lib/uuid.js";
import { validateClientInput } from "../../src/lib/client-validation.js";
import { getClient, permanentlyDeleteClient, setClientArchived, updateClient } from "../../src/server/clients.js";
import type { ClientDeletionPlan, ClientDeletionStrategy } from "../../src/types/client.js";
import { ApiError, jsonResponse, methodNotAllowed, readJson } from "../../src/server/http.js";
import { withAuthenticatedApi, withVaultAuthenticatedApi } from "../../src/server/auth.js";

async function handler(request: Request): Promise<Response> {
  const id = new URL(request.url).pathname.split("/").filter(Boolean).at(-1) ?? "";
  if (!isUuid(id)) throw new ApiError(404, "CLIENT_NOT_FOUND", "This client no longer exists.");
  if (request.method === "GET") return jsonResponse({ item: await getClient(id) });
  if (request.method === "PUT") {
    const result = validateClientInput(await readJson(request));
    if (!result.ok) throw new ApiError(422, "VALIDATION_ERROR", result.message, { field: result.field });
    return jsonResponse({ item: await updateClient(id, result.value) });
  }
  if (request.method === "PATCH") {
    const body = await readJson(request, 4096);
    if (typeof body !== "object" || body === null || Array.isArray(body) ||
        !["archive", "restore"].includes(String((body as Record<string, unknown>).action))) {
      throw new ApiError(422, "VALIDATION_ERROR", "Choose archive or restore.");
    }
    const archived = (body as { action: "archive" | "restore" }).action === "archive";
    return jsonResponse({ item: await setClientArchived(id, archived) });
  }
  if (request.method === "DELETE") {
    const plan = validateDeletionPlan(await readJson(request), id);
    await permanentlyDeleteClient(id, plan);
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }
  return methodNotAllowed(["GET", "PUT", "PATCH", "DELETE"]);
}

function validateDeletionPlan(value: unknown, clientId: string): ClientDeletionPlan {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ApiError(422, "VALIDATION_ERROR", "Choose what to do with this client's associated records.");
  }
  const body = value as Record<string, unknown>;
  const strategies: ClientDeletionStrategy[] = ["keep-domains", "keep-domains-delete-credentials", "delete-associated-records"];
  const countFields = ["expectedDomainCount", "expectedCredentialCount", "expectedRenewalHistoryCount"] as const;
  if (!strategies.includes(body.strategy as ClientDeletionStrategy) ||
      countFields.some((field) => !Number.isSafeInteger(body[field]) || Number(body[field]) < 0)) {
    throw new ApiError(422, "VALIDATION_ERROR", "Choose a valid deletion plan and review the associated record counts.");
  }
  const plan: ClientDeletionPlan = {
    strategy: body.strategy as ClientDeletionStrategy,
    replacementClientId: undefined,
    expectedDomainCount: Number(body.expectedDomainCount),
    expectedCredentialCount: Number(body.expectedCredentialCount),
    expectedRenewalHistoryCount: Number(body.expectedRenewalHistoryCount),
  } satisfies Omit<ClientDeletionPlan, "replacementClientId"> & { replacementClientId?: string };
  if (body.replacementClientId !== undefined) {
    if (typeof body.replacementClientId !== "string" || !isUuid(body.replacementClientId) || body.replacementClientId === clientId) {
      throw new ApiError(422, "VALIDATION_ERROR", "Choose another valid client for the credentials.");
    }
    plan.replacementClientId = body.replacementClientId;
  }
  if (plan.strategy === "keep-domains" && plan.expectedCredentialCount > 0 && !plan.replacementClientId) {
    throw new ApiError(422, "CLIENT_REPLACEMENT_REQUIRED", "Choose an active client for the credentials, or explicitly choose to delete them.");
  }
  if (plan.strategy !== "keep-domains" && plan.replacementClientId) {
    throw new ApiError(422, "VALIDATION_ERROR", "A replacement client is only used when keeping credentials.");
  }
  return plan;
}

export default {
  fetch: (request: Request) => request.method === "DELETE"
    ? withVaultAuthenticatedApi(handler, ["DELETE"])(request)
    : withAuthenticatedApi(handler, ["PUT", "PATCH"])(request),
};
