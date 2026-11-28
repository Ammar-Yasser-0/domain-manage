import { isUuid } from "../../../src/lib/uuid.js";
import { getCredentialSecretField, getCredentialSecretPresence, getCredentialSecrets } from "../../../src/server/credentials.js";
import { credentialSecretFields, type CredentialSecretField } from "../../../src/types/credential.js";
import { ApiError, jsonResponse, methodNotAllowed } from "../../../src/server/http.js";
import { withVaultAuthenticatedApi } from "../../../src/server/auth.js";

async function handler(request: Request): Promise<Response> {
  if (request.method !== "GET") return methodNotAllowed(["GET"]);
  const id = new URL(request.url).pathname.split("/").filter(Boolean).at(-2) ?? "";
  if (!isUuid(id)) throw new ApiError(404, "CREDENTIAL_NOT_FOUND", "This credential no longer exists.");
  const query = new URL(request.url).searchParams;
  const field = query.get("field");
  if (query.has("presence")) {
    if (query.getAll("presence").length !== 1 || query.get("presence") !== "1" || query.has("field")) {
      throw new ApiError(422, "VALIDATION_ERROR", "Choose a valid confidential field request.");
    }
    return jsonResponse({ presence: await getCredentialSecretPresence(id) });
  }
  if (field) {
    if (!credentialSecretFields.includes(field as CredentialSecretField)) throw new ApiError(422, "VALIDATION_ERROR", "Choose a valid confidential field.");
    return jsonResponse({ value: await getCredentialSecretField(id, field as CredentialSecretField) });
  }
  return jsonResponse(await getCredentialSecrets(id));
}

export default { fetch: withVaultAuthenticatedApi(handler) };
