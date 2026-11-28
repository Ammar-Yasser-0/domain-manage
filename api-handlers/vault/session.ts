import {
  getVaultAuthenticationConfiguration,
  getVaultSessionId,
  getVaultSessionCookie,
  hasVaultAuthenticationConfiguration,
  verifyVaultSessionToken,
  withAuthenticatedApi,
} from "../../src/server/auth.js";
import { hasEncryptionConfiguration } from "../../src/server/vault-crypto.js";
import { jsonResponse, methodNotAllowed } from "../../src/server/http.js";
import { isVaultSessionActive } from "../../src/server/vault-sessions.js";

async function handler(request: Request): Promise<Response> {
  if (request.method !== "GET") return methodNotAllowed(["GET"]);
  const configured = hasVaultAuthenticationConfiguration() && hasEncryptionConfiguration();
  const token = getVaultSessionCookie(request);
  if (!configured) return jsonResponse({ configured: false, unlocked: false });
  const { sessionSecret } = getVaultAuthenticationConfiguration();
  const sessionId = getVaultSessionId(token, sessionSecret);
  const unlocked = Boolean(sessionId && verifyVaultSessionToken(token, sessionSecret) &&
    await isVaultSessionActive(sessionId, sessionSecret));
  return jsonResponse({ configured: true, unlocked });
}

export default { fetch: withAuthenticatedApi(handler) };
