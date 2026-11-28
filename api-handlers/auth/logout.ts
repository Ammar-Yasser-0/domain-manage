import {
  assertSameOrigin,
  clearSessionCookie,
  clearVaultSessionCookie,
  hasVaultAuthenticationConfiguration,
} from "../../src/server/auth.js";
import { revokeAllVaultSessions } from "../../src/server/vault-sessions.js";
import {
  ApiError,
  jsonResponse,
  methodNotAllowed,
  withApiErrors,
} from "../../src/server/http.js";

async function handler(request: Request): Promise<Response> {
  if (request.method !== "POST") {
    return methodNotAllowed(["POST"]);
  }

  assertSameOrigin(request);

  if (hasVaultAuthenticationConfiguration()) {
    try {
      await revokeAllVaultSessions();
    } catch {
      throw new ApiError(503, "VAULT_LOGOUT_UNAVAILABLE", "Vault access could not be invalidated. Please try logging out again.");
    }
  }

  const headers = new Headers();
  headers.append("Set-Cookie", clearSessionCookie());
  headers.append("Set-Cookie", clearVaultSessionCookie());
  return jsonResponse({ authenticated: false }, 200, headers);
}

export default { fetch: withApiErrors(handler) };
