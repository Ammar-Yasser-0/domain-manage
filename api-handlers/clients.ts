import { validateClientInput } from "../src/lib/client-validation.js";
import { listClients, createClient } from "../src/server/clients.js";
import { ApiError, jsonResponse, methodNotAllowed, readJson } from "../src/server/http.js";
import { withAuthenticatedApi } from "../src/server/auth.js";

async function handler(request: Request): Promise<Response> {
  if (request.method === "GET") {
    const query = new URL(request.url).searchParams;
    const status = query.get("status") ?? "all";
    const archived = query.get("archived") ?? "active";
    if (!["all", "active", "inactive"].includes(status) || !["all", "active", "archived"].includes(archived)) {
      throw new ApiError(422, "VALIDATION_ERROR", "Choose valid client filters.");
    }
    const items = await listClients({
      search: query.get("search") ?? "",
      status: status as "all" | "active" | "inactive",
      archived: archived as "all" | "active" | "archived",
    });
    return jsonResponse({ items });
  }

  if (request.method === "POST") {
    const result = validateClientInput(await readJson(request));
    if (!result.ok) throw new ApiError(422, "VALIDATION_ERROR", result.message, { field: result.field });
    return jsonResponse({ item: await createClient(result.value) }, 201);
  }
  return methodNotAllowed(["GET", "POST"]);
}

export default { fetch: withAuthenticatedApi(handler, ["POST"]) };
