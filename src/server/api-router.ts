import authLogin from "../../api-handlers/auth/login.js";
import authLogout from "../../api-handlers/auth/logout.js";
import authSession from "../../api-handlers/auth/session.js";
import clients from "../../api-handlers/clients.js";
import clientItem from "../../api-handlers/clients/[id].js";
import clientPrivateNotes from "../../api-handlers/clients/[id]/private-notes.js";
import credentials from "../../api-handlers/credentials.js";
import credentialItem from "../../api-handlers/credentials/[id].js";
import credentialSecrets from "../../api-handlers/credentials/[id]/secrets.js";
import domains from "../../api-handlers/domains.js";
import domainItem from "../../api-handlers/domains/[id].js";
import domainHistory from "../../api-handlers/domains/[id]/history.js";
import domainRenew from "../../api-handlers/domains/[id]/renew.js";
import domainExport from "../../api-handlers/exports/domains.js";
import vaultActivity from "../../api-handlers/vault/activity.js";
import vaultLock from "../../api-handlers/vault/lock.js";
import vaultSession from "../../api-handlers/vault/session.js";
import vaultUnlock from "../../api-handlers/vault/unlock.js";
import { jsonResponse } from "./http.js";

type ApiHandler = {
  fetch: (request: Request) => Response | Promise<Response>;
};

type ApiRoute = {
  pattern: RegExp;
  handler: ApiHandler;
};

const REWRITE_PATH_PARAMETER = "__df_path";
const routes: readonly ApiRoute[] = [
  { pattern: /^\/api\/auth\/login\/?$/, handler: authLogin },
  { pattern: /^\/api\/auth\/logout\/?$/, handler: authLogout },
  { pattern: /^\/api\/auth\/session\/?$/, handler: authSession },
  { pattern: /^\/api\/clients\/[^/]+\/private-notes\/?$/, handler: clientPrivateNotes },
  { pattern: /^\/api\/clients\/[^/]+\/?$/, handler: clientItem },
  { pattern: /^\/api\/clients\/?$/, handler: clients },
  { pattern: /^\/api\/credentials\/[^/]+\/secrets\/?$/, handler: credentialSecrets },
  { pattern: /^\/api\/credentials\/[^/]+\/?$/, handler: credentialItem },
  { pattern: /^\/api\/credentials\/?$/, handler: credentials },
  { pattern: /^\/api\/domains\/[^/]+\/history\/?$/, handler: domainHistory },
  { pattern: /^\/api\/domains\/[^/]+\/renew\/?$/, handler: domainRenew },
  { pattern: /^\/api\/domains\/[^/]+\/?$/, handler: domainItem },
  { pattern: /^\/api\/domains\/?$/, handler: domains },
  { pattern: /^\/api\/exports\/domains\/?$/, handler: domainExport },
  { pattern: /^\/api\/vault\/activity\/?$/, handler: vaultActivity },
  { pattern: /^\/api\/vault\/lock\/?$/, handler: vaultLock },
  { pattern: /^\/api\/vault\/session\/?$/, handler: vaultSession },
  { pattern: /^\/api\/vault\/unlock\/?$/, handler: vaultUnlock },
];

export function resolveApiHandler(pathname: string): ApiHandler | null {
  return routes.find((route) => route.pattern.test(pathname))?.handler ?? null;
}

export function normalizeApiRequest(request: Request): Request {
  const url = new URL(request.url);
  const rewrittenPath = url.searchParams.get(REWRITE_PATH_PARAMETER);

  if (url.pathname === "/api/index" && rewrittenPath !== null) {
    if (/^[a-zA-Z0-9/_-]+$/.test(rewrittenPath) && !rewrittenPath.startsWith("/")) {
      url.pathname = "/api/" + rewrittenPath;
    }
  }

  url.searchParams.delete(REWRITE_PATH_PARAMETER);

  if (url.href === request.url) {
    return request;
  }

  return new Request(url, request);
}

export async function dispatchApiRequest(request: Request): Promise<Response> {
  const routedRequest = normalizeApiRequest(request);
  const handler = resolveApiHandler(new URL(routedRequest.url).pathname);

  if (!handler) {
    return jsonResponse(
      {
        error: {
          code: "NOT_FOUND",
          message: "The requested API route was not found.",
        },
      },
      404,
    );
  }

  return handler.fetch(routedRequest);
}