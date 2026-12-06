import { mcp } from "@better-auth/mcp";
import { cimd } from "@better-auth/cimd";
import { jwt, organization } from "better-auth/plugins";

import { fetchClientMetadataResource } from "./cimd-transport";

export const baseURL = "https://learn-mcp-step-04.ahmed-stockroom.workers.dev";
export const mcpResource = "https://learn-mcp-step-04.ahmed-stockroom.workers.dev/mcp";

export type AuthBindings = {
  AUTH_DB: D1Database;
  BETTER_AUTH_SECRET: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
};

export function buildAuthOptions(bindings: AuthBindings) {
  const database = bindings.AUTH_DB;
  return {
    appName: "Stockroom Step 04",
    baseURL,
    // Keep browser-origin checks pinned to this Worker; OAuth client redirects
    // are separately matched exactly against each registered client's URIs.
    trustedOrigins: [baseURL],
    basePath: "/api/auth",
    secret: bindings.BETTER_AUTH_SECRET,
    database,
    disabledPaths: ["/token"],
    socialProviders: {
      google: {
        clientId: bindings.GOOGLE_CLIENT_ID,
        clientSecret: bindings.GOOGLE_CLIENT_SECRET,
        accessType: "offline" as const,
        prompt: "select_account consent" as const,
      },
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user: { id: string; name: string }) => {
            const suffix = user.id.toLowerCase().replace(/[^a-z0-9-]/g, "");
            const organizationId = `personal-${suffix}`;
            const createdAt = Date.now();
            await database.batch([
              database.prepare(
                "INSERT OR IGNORE INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)",
              ).bind(organizationId, `${user.name}'s Stockroom`, organizationId, createdAt),
              database.prepare(
                "INSERT OR IGNORE INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)",
              ).bind(`personal-member-${suffix}`, organizationId, user.id, "admin", createdAt),
            ]);
          },
        },
      },
    },
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      organization({ creatorRole: "admin" }),
      mcp({
        resource: mcpResource,
        loginPage: "/sign-in",
        consentPage: "/consent",
        postLogin: {
          page: "/select-company",
          shouldRedirect: async ({ user, session, isContinuation }) => {
            const companies = await database.prepare(
              "SELECT organizationId FROM member WHERE userId = ? ORDER BY createdAt LIMIT 2",
            ).bind(user.id).all<{ organizationId: string }>();
            const rows = companies.results ?? [];
            if (rows.length === 0) return true;
            if (rows.length === 1) return false;
            if (!isContinuation) return true;
            return !rows.some((company) => company.organizationId === session.activeOrganizationId);
          },
          consentReferenceId: async ({ user, session }) => {
            const companies = await database.prepare(
              "SELECT organizationId FROM member WHERE userId = ? ORDER BY createdAt LIMIT 2",
            ).bind(user.id).all<{ organizationId: string }>();
            const rows = companies.results ?? [];
            const active = rows.find((company) => company.organizationId === session.activeOrganizationId);
            const companyId = active?.organizationId ?? (rows.length === 1 ? rows[0]?.organizationId : undefined);
            if (!companyId) throw new Error("Choose a Stockroom company before approving this connection.");
            return companyId;
          },
        },
        scopes: ["openid", "profile", "email", "offline_access", "mcp:tools"],
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        clientRegistrationDefaultScopes: ["openid", "profile", "email", "offline_access", "mcp:tools"],
        customAccessTokenClaims: async ({ user, referenceId }) => {
          if (!user) throw new Error("This MCP server requires a signed-in user.");
          if (!referenceId) throw new Error("This MCP connection has no selected Stockroom company.");
          const membership = await database.prepare(
            "SELECT organizationId FROM member WHERE organizationId = ? AND userId = ? LIMIT 1",
          ).bind(referenceId, user.id).first<{ organizationId: string }>();
          if (!membership) throw new Error("You no longer belong to the selected Stockroom company.");
          return { orgId: membership.organizationId };
        },
      }),
      cimd({
        fetchClientMetadataResource,
        metadataProfile: "mcp-2026-07-28",
      }),
    ],
  };
}
