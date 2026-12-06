import { createMcpHandler } from "agents/mcp/server";
import { requireMcpAuth } from "@better-auth/mcp";
import { env } from "cloudflare:workers";

import { auth, mcpResource } from "./auth";
import { createServer } from "./server";

const authorizationServerDiscoveryPaths = new Set([
  // RFC 8414 places .well-known between the host and an issuer path.
  // This is the URL Claude actually requests for the /api/auth issuer.
  "/.well-known/oauth-authorization-server/api/auth",
  "/.well-known/openid-configuration/api/auth",
  // Better Auth also serves discovery beneath its configured base path.
  "/api/auth/.well-known/oauth-authorization-server",
  "/api/auth/.well-known/openid-configuration",
]);

// Built once at module level; each authenticated request gets a fresh server.
const mcpHandler = createMcpHandler(
  ({ authInfo }) => {
    const userId = authInfo?.extra?.sub;
    const orgId = authInfo?.extra?.orgId;
    const role = authInfo?.extra?.role;
    if (
      typeof userId !== "string" ||
      typeof orgId !== "string" ||
      (role !== "admin" && role !== "member")
    ) {
      throw new Error("The verified token is missing its user or company identity.");
    }
    return createServer(() => mcpHandler.notify.resourcesChanged(), { userId, orgId, role });
  },
  {
    route: "/mcp",
    legacy: "reject",
  },
);

const protectedMcp = requireMcpAuth(
  auth,
  async (request, claims) => {
    const userId = claims.sub;
    const orgId = claims.orgId;
    if (typeof userId !== "string" || typeof orgId !== "string") {
      return new Response(JSON.stringify({ error: "invalid_token" }), {
        status: 401,
        headers: { "content-type": "application/json", "cache-control": "no-store" },
      });
    }

    // Membership and role changes take effect on the next request.
    const membership = await env.AUTH_DB.prepare(
      "SELECT role FROM member WHERE organizationId = ? AND userId = ? LIMIT 1",
    ).bind(orgId, userId).first<{ role: string }>();
    if (!membership || !["admin", "member"].includes(membership.role)) {
      return new Response(JSON.stringify({ error: "forbidden" }), {
        status: 403,
        headers: { "content-type": "application/json", "cache-control": "no-store" },
      });
    }

    const token = request.headers.get("authorization")?.slice("Bearer ".length) ?? "";
    const scopes = typeof claims.scope === "string" ? claims.scope.split(" ").filter(Boolean) : [];
    return mcpHandler.fetch(request, {
      authInfo: {
        token,
        clientId: typeof claims.azp === "string" ? claims.azp : "oauth-client",
        scopes,
        expiresAt: typeof claims.exp === "number" ? claims.exp : undefined,
        resource: new URL(mcpResource),
        extra: { ...claims, role: membership.role },
      },
    });
  },
  {
    resource: mcpResource,
    requiredScopes: ["mcp:tools"],
  },
);

async function handleAuthRequest(request: Request): Promise<Response> {
  const response = await auth.handler(request);
  const { pathname } = new URL(request.url);

  // Claude continued choosing CIMD even when its connector was set to DCR.
  // Keep CIMD installed, but advertise DCR as the supported registration path.
  if (
    request.method !== "GET" ||
    !authorizationServerDiscoveryPaths.has(pathname) ||
    !response.ok
  ) {
    return response;
  }

  const body: unknown = await response.clone().json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return response;

  const metadata = { ...body, client_id_metadata_document_supported: false };
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  headers.delete("etag");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(metadata), {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  fetch(request: Request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/mcp") return protectedMcp(request);
    if (pathname.startsWith("/api/auth/") || pathname.startsWith("/.well-known/")) {
      return handleAuthRequest(request);
    }
    if (["/sign-in", "/consent", "/select-company", "/auth-ui.js"].includes(pathname)) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
