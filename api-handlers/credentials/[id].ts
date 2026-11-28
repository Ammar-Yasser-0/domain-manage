import { isUuid } from "../../src/lib/uuid.js";
import { validateCredentialInput } from "../../src/lib/credential-validation.js";
import { getCredential, permanentlyDeleteCredential, setCredentialArchived, updateCredential } from "../../src/server/credentials.js";
import { ApiError, jsonResponse, methodNotAllowed, readJson } from "../../src/server/http.js";
import { withAuthenticatedApi, withVaultAuthenticatedApi } from "../../src/server/auth.js";

async function handler(request: Request): Promise<Response> {
  const id = new URL(request.url).pathname.split("/").filter(Boolean).at(-1) ?? "";
  if (!isUuid(id)) throw new ApiError(404, "CREDENTIAL_NOT_FOUND", "This credential no longer exists.");
  if (request.method === "GET") return jsonResponse({ item: await getCredential(id) });
  if (request.method === "PUT") {
    const result = validateCredentialInput(await readJson(request));
    if (!result.ok) throw new ApiError(422, "VALIDATION_ERROR", result.message, { field: result.field });
    return jsonResponse({ item: await updateCredential(id, result.value) });
  }
  if (request.method === "PATCH") {
    const body = await readJson(request, 4096);
    if (typeof body !== "object" || body === null || Array.isArray(body) ||
        !["archive", "restore"].includes(String((body as Record<string, unknown>).action))) {
      throw new ApiError(422, "VALIDATION_ERROR", "Choose archive or restore.");
    }
    const archived = (body as { action: "archive" | "restore" }).action === "archive";
    return jsonResponse({ item: await setCredentialArchived(id, archived) });
  }
  if (request.method === "DELETE") {
    await permanentlyDeleteCredential(id);
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }
  return methodNotAllowed(["GET", "PUT", "PATCH", "DELETE"]);
}

export default {
  fetch: (request: Request) => request.method === "GET"
    ? withAuthenticatedApi(handler)(request)
    : withVaultAuthenticatedApi(handler, ["PUT", "PATCH", "DELETE"])(request),
};
