import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

export async function getConnectionString(): Promise<string> {
  const processValue = process.env.postgress;
  if (processValue) return processValue;

  const file = await readFile(resolve(process.cwd(), ".dev.vars"), "utf8");
  const line = file.split(/\r?\n/).find((entry) => entry.trim().startsWith("postgress="));
  const value = line?.slice(line.indexOf("=") + 1).trim().replace(/^(["'])(.*)\1$/, "$2");
  if (!value || value.startsWith("replace-with-")) {
    throw new Error("Set the postgress secret in .dev.vars before running database commands.");
  }
  return value;
}

export function expectedBranchId(): string {
  const argIndex = process.argv.indexOf("--expected-branch-id");
  const id = argIndex >= 0 ? process.argv[argIndex + 1] : undefined;
  if (!id?.startsWith("br-")) {
    throw new Error("Pass --expected-branch-id br-… to verify the target Neon branch before writing.");
  }
  return id;
}
