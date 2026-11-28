import { validateDomainInput } from "../../src/lib/domain-validation.js";
import { permanentlyDeleteDomain, updateDomain } from "../../src/server/domains.js";
import type { DomainDeletionPlan } from "../../src/types/domain.js";
import {
  ApiError,
  jsonResponse,
  methodNotAllowed,
  readJson,
} from "../../src/server/http.js";
import { withAuthenticatedApi, withVaultAuthenticatedApi } from "../../src/server/auth.js";

async function handler(request: Request): Promise<Response> {
  const id = getDomainId(request);

  if (request.method === "PUT") {
    const result = validateDomainInput(await readJson(request));

    if (!result.ok) {
      throw new ApiError(422, "VALIDATION_ERROR", result.message, {
        field: result.field,
      });
    }

    return jsonResponse(
      await updateDomain(
        id,
        result.value.domainName,
        result.value.expirationDate,
        result.value.clientId,
      ),
    );
  }

  if (request.method === "DELETE") {
    const plan = validateDeletionPlan(await readJson(request));
    await permanentlyDeleteDomain(id, plan);
    return new Response(null, {
      status: 204,
      headers: { "Cache-Control": "no-store" },
    });
  }

  return methodNotAllowed(["PUT", "DELETE"]);
}

function validateDeletionPlan(value: unknown): DomainDeletionPlan {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ApiError(422, "VALIDATION_ERROR", "Review the associated credentials and renewal history before deleting this domain.");
  }
  const body = value as Record<string, unknown>;
  if (typeof body.deleteCredentials !== "boolean" ||
      !Number.isSafeInteger(body.expectedCredentialCount) || Number(body.expectedCredentialCount) < 0 ||
      !Number.isSafeInteger(body.expectedRenewalHistoryCount) || Number(body.expectedRenewalHistoryCount) < 0) {
    throw new ApiError(422, "VALIDATION_ERROR", "Choose a valid deletion plan and review the associated record counts.");
  }
  return {
    deleteCredentials: body.deleteCredentials,
    expectedCredentialCount: Number(body.expectedCredentialCount),
    expectedRenewalHistoryCount: Number(body.expectedRenewalHistoryCount),
  };
}

function getDomainId(request: Request): string {
  const segments = new URL(request.url).pathname.split("/").filter(Boolean);
  const id = segments.at(-1) ?? "";

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    throw new ApiError(400, "INVALID_DOMAIN_ID", "The domain id is invalid.");
  }

  return id;
}

export default {
  fetch: (request: Request) => request.method === "DELETE"
    ? withVaultAuthenticatedApi(handler, ["DELETE"])(request)
    : withAuthenticatedApi(handler, ["PUT"])(request),
};
