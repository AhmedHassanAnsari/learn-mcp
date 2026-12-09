import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const varsText = await readFile(resolve(process.cwd(), ".dev.database-url"), "utf8").catch(() => "");
const databaseLine = varsText.split(/\r?\n/u).find((line) => line.startsWith("DATABASE_URL="));
const devConnection = databaseLine?.slice("DATABASE_URL=".length).trim().replace(/^(["'])(.*)\1$/u, "$2");
if (!devConnection || devConnection.startsWith("replace-with-")) {
  throw new Error("Set DATABASE_URL in .dev.database-url to the Step 06 development branch before running locally.");
}

const wranglerCli = resolve(process.cwd(), "node_modules", "wrangler", "bin", "wrangler.js");
const child = spawn(process.execPath, [wranglerCli, "dev"], {
  stdio: "inherit",
  env: {
    ...process.env,
    CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: devConnection,
  },
});
child.on("error", () => {
  console.error("Could not start Wrangler. Install this step's dependencies, then retry.");
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
