import { betterAuth } from "better-auth";
import { env } from "cloudflare:workers";

import { buildAuthOptions, mcpResource } from "./auth-options";

export { mcpResource };
export const auth = betterAuth(buildAuthOptions(env));
