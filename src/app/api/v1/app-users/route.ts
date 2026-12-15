import {
  type AppUserListCriteria,
  createAppUserForApi,
  listAppUsersForApi,
} from "@/application/public-api/app-users";
import { appUserDeps } from "../_lib/deps";
import { apiJson, withApiKey } from "../_lib/handler";
import {
  parseCursor,
  parseEnum,
  parseLimit,
  parseSort,
  parseUuid,
  queryString,
  readJsonObject,
} from "../_lib/query";

export const dynamic = "force-dynamic";

function criteria(request: Request): AppUserListCriteria {
  const params = new URL(request.url).searchParams;
  return {
    q: queryString(params, "q"),
    origine: parseEnum(params, "origine", ["saisie", "libre"] as const),
    chatbotId: parseUuid(params, "chatbotId"),
    limit: parseLimit(params),
    cursor: parseCursor(params),
    sort: parseSort(params),
  };
}

export const GET = withApiKey("app_users:read", async ({ request, requestId, principal }) => {
  const page = await listAppUsersForApi(appUserDeps(), principal.organizationId, criteria(request));
  return apiJson(page, requestId);
});

export const POST = withApiKey("app_users:write", async ({ request, requestId, principal }) => {
  const body = await readJsonObject(request);
  const data = await createAppUserForApi(
    appUserDeps(),
    principal.organizationId,
    principal.createdBy,
    body,
  );
  return apiJson({ data }, requestId, 201, {
    Location: `/api/v1/app-users/${data.id}`,
  });
});
