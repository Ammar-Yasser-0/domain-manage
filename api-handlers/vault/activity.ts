import { jsonResponse, methodNotAllowed } from "../../src/server/http.js";
import { withVaultAuthenticatedApi } from "../../src/server/auth.js";

async function handler(request: Request): Promise<Response> {
  if (request.method !== "POST") return methodNotAllowed(["POST"]);
  return jsonResponse({ unlocked: true });
}

export default { fetch: withVaultAuthenticatedApi(handler, ["POST"]) };
