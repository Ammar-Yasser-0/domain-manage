import {
  clearVaultSessionCookie,
  getVaultAuthenticationConfiguration,
  getVaultSessionId,
  getVaultSessionCookie,
  hasVaultAuthenticationConfiguration,
  verifyVaultSessionToken,
  withAuthenticatedApi,
} from "../../src/server/auth.js";
import { revokeVaultSession } from "../../src/server/vault-sessions.js";
import { jsonResponse, methodNotAllowed } from "../../src/server/http.js";

async function handler(request: Request): Promise<Response> {
  if (request.method !== "POST") return methodNotAllowed(["POST"]);
  const token = getVaultSessionCookie(request);
  if (hasVaultAuthenticationConfiguration()) {
    const configuration = getVaultAuthenticationConfiguration();
    const sessionId = getVaultSessionId(token, configuration.sessionSecret);
    if (sessionId && verifyVaultSessionToken(token, configuration.sessionSecret)) {
      await revokeVaultSession(sessionId, configuration.sessionSecret);
    }
  }
  return jsonResponse({ unlocked: false }, 200, { "Set-Cookie": clearVaultSessionCookie() });
}

export default { fetch: withAuthenticatedApi(handler, ["POST"]) };
