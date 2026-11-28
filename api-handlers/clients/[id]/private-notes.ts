import { isUuid } from "../../../src/lib/uuid.js";
import { validateClientPrivateNotes } from "../../../src/lib/client-validation.js";
import { getClientPrivateNotes, updateClientPrivateNotes } from "../../../src/server/clients.js";
import { ApiError, jsonResponse, methodNotAllowed, readJson } from "../../../src/server/http.js";
import { withVaultAuthenticatedApi } from "../../../src/server/auth.js";

async function handler(request: Request): Promise<Response> {
  const id = new URL(request.url).pathname.split("/").filter(Boolean).at(-2) ?? "";
  if (!isUuid(id)) throw new ApiError(404, "CLIENT_NOT_FOUND", "This client no longer exists.");
  if (request.method === "GET") return jsonResponse(await getClientPrivateNotes(id));
  if (request.method === "PUT") {
    const result = validateClientPrivateNotes(await readJson(request));
    if (!result.ok) throw new ApiError(422, "VALIDATION_ERROR", result.message, { field: result.field });
    await updateClientPrivateNotes(id, result.value.notes);
    return jsonResponse({ saved: true });
  }
  return methodNotAllowed(["GET", "PUT"]);
}

export default { fetch: withVaultAuthenticatedApi(handler, ["PUT"]) };
