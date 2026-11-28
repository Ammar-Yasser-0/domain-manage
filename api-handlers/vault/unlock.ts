import {
  assertSameOrigin,
  createVaultSessionToken,
  getAuthConfiguration,
  getVaultAuthenticationConfiguration,
  getVaultSessionId,
  hasVaultAuthenticationConfiguration,
  vaultSessionCookie,
  verifyVaultPassword,
  withAuthenticatedApi,
} from "../../src/server/auth.js";
import { hasEncryptionConfiguration } from "../../src/server/vault-crypto.js";
import { recordLoginAttempt } from "../../src/server/login-rate-limit.js";
import { registerVaultSession } from "../../src/server/vault-sessions.js";
import { ApiError, jsonResponse, methodNotAllowed, readJson } from "../../src/server/http.js";

async function handler(request: Request): Promise<Response> {
  if (request.method !== "POST") return methodNotAllowed(["POST"]);
  assertSameOrigin(request);
  if (!hasVaultAuthenticationConfiguration() || !hasEncryptionConfiguration()) {
    throw new ApiError(503, "VAULT_NOT_CONFIGURED", "The vault is not configured yet.");
  }

  const appConfiguration = getAuthConfiguration();
  const rateLimit = await recordLoginAttempt(request, appConfiguration.sessionSecret, "vault");
  if (rateLimit.limited) {
    return jsonResponse({ error: { code: "RATE_LIMITED", message: "Too many unlock attempts. Try again shortly." } }, 429,
      { "Retry-After": String(rateLimit.retryAfterSeconds) });
  }

  const body = await readJson(request, 4096);
  if (typeof body !== "object" || body === null || Array.isArray(body) ||
      typeof (body as Record<string, unknown>).password !== "string") {
    throw new ApiError(422, "VALIDATION_ERROR", "Enter your vault password.");
  }
  const configuration = getVaultAuthenticationConfiguration();
  if (!await verifyVaultPassword((body as { password: string }).password, configuration)) {
    throw new ApiError(401, "INVALID_VAULT_PASSWORD", "The vault password is incorrect.");
  }

  const token = createVaultSessionToken(configuration.sessionSecret);
  const sessionId = getVaultSessionId(token, configuration.sessionSecret);
  if (!sessionId) throw new ApiError(500, "VAULT_SESSION_FAILED", "The vault could not be unlocked.");
  await registerVaultSession(sessionId, configuration.sessionSecret);
  return jsonResponse(
    { unlocked: true },
    200,
    { "Set-Cookie": vaultSessionCookie(token) },
  );
}

export default { fetch: withAuthenticatedApi(handler, ["POST"]) };
