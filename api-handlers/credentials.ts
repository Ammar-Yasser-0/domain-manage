import { credentialCategories, type CredentialCategory } from "../src/types/credential.js";
import { validateCredentialInput } from "../src/lib/credential-validation.js";
import { isUuid } from "../src/lib/uuid.js";
import { createCredential, listCredentials } from "../src/server/credentials.js";
import { ApiError, jsonResponse, methodNotAllowed, readJson } from "../src/server/http.js";
import { withAuthenticatedApi, withVaultAuthenticatedApi } from "../src/server/auth.js";

async function handler(request: Request): Promise<Response> {
  if (request.method === "GET") {
    const query = new URL(request.url).searchParams;
    const archived = query.get("archived") ?? "active";
    const category = query.get("category") ?? "";
    const clientId = query.get("clientId") ?? "";
    const domainId = query.get("domainId") ?? "";
    if (!["all", "active", "archived"].includes(archived)) {
      throw new ApiError(422, "VALIDATION_ERROR", "Choose a valid archive filter.");
    }
    if (category && !credentialCategories.includes(category as CredentialCategory)) {
      throw new ApiError(422, "VALIDATION_ERROR", "Choose a valid credential category.");
    }
    if ((clientId && !isUuid(clientId)) || (domainId && !isUuid(domainId))) {
      throw new ApiError(422, "VALIDATION_ERROR", "Choose valid client and domain filters.");
    }
    return jsonResponse({ items: await listCredentials({
      search: query.get("search") ?? "", clientId, domainId, category,
      archived: archived as "all" | "active" | "archived",
    }) });
  }
  if (request.method === "POST") {
    const result = validateCredentialInput(await readJson(request));
    if (!result.ok) throw new ApiError(422, "VALIDATION_ERROR", result.message, { field: result.field });
    if (result.value.clearConfidentialFields?.length || result.value.clearCustomFields?.length) {
      throw new ApiError(422, "VALIDATION_ERROR", "Saved fields can only be cleared while editing a credential.");
    }
    return jsonResponse({ item: await createCredential(result.value) }, 201);
  }
  return methodNotAllowed(["GET", "POST"]);
}

export default {
  fetch: (request: Request) => request.method === "POST"
    ? withVaultAuthenticatedApi(handler, ["POST"])(request)
    : withAuthenticatedApi(handler)(request),
};
