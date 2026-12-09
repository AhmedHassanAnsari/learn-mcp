import { request } from "node:https";
import { checkServerIdentity } from "node:tls";
import { isPublicRoutableHost } from "@better-auth/core/utils/host";

type DnsAnswer = { type?: number; data?: string };
type DnsResponse = { Answer?: DnsAnswer[] };

export function isPublicCimdAddress(address: string): boolean {
  return isPublicRoutableHost(address);
}

export function assertCimdResponseStatus(status: number): void {
  if (status >= 300 && status < 400 && status !== 304) {
    throw new Error(`CIMD metadata fetch refused HTTP redirect (${status}).`);
  }
}

export function concatenateCimdResponseBody(chunks: Uint8Array[]): ArrayBuffer {
  const bytes = Buffer.concat(chunks);
  const body = new Uint8Array(bytes.byteLength);
  body.set(bytes);
  return body.buffer;
}

async function resolvePublicIpv4(hostname: string, signal?: AbortSignal): Promise<string> {
  const answers: DnsAnswer[] = [];
  for (const type of ["A", "AAAA"]) {
    const resolverUrl = new URL("https://cloudflare-dns.com/dns-query");
    resolverUrl.searchParams.set("name", hostname);
    resolverUrl.searchParams.set("type", type);
    const response = await fetch(resolverUrl, {
      headers: { accept: "application/dns-json" },
      redirect: "manual",
      signal,
    });
    if (response.status !== 200) throw new Error("CIMD DNS resolution failed.");
    const result = (await response.json()) as DnsResponse;
    answers.push(...(result.Answer ?? []));
  }

  const addressRecords = answers.filter((answer) => answer.data && (answer.type === 1 || answer.type === 28));
  if (addressRecords.length === 0) throw new Error("CIMD hostname has no address records.");
  for (const answer of addressRecords) {
    if (!isPublicCimdAddress(answer.data!)) {
      throw new Error("CIMD hostname resolved to a non-public address.");
    }
  }

  const ipv4 = addressRecords.find((answer) => answer.type === 1)?.data;
  if (!ipv4) throw new Error("CIMD hostnames must have a public IPv4 address.");
  return ipv4;
}

/**
 * Fetch only public HTTPS resources and pin the connection to the IP resolved
 * once above. TLS still verifies the original hostname, and redirects are
 * returned to Better Auth for rejection instead of being followed here.
 */
export async function fetchClientMetadataResource(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input.toString());
  if (url.protocol !== "https:" || url.username || url.password || url.hash || url.port && url.port !== "443") {
    throw new Error("CIMD permits public HTTPS URLs only.");
  }
  const method = (init.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  if (method !== "GET" && method !== "HEAD") throw new Error("CIMD supports GET and HEAD only.");
  if (init.body) throw new Error("CIMD requests cannot include a body.");

  const ip = await resolvePublicIpv4(url.hostname, init.signal ?? undefined);
  const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined));
  headers.set("host", url.host);
  headers.set("accept-encoding", "identity");
  headers.set("connection", "close");

  return await new Promise<Response>((resolve, reject) => {
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    const requestOptions = {
      hostname: ip,
      port: 443,
      path: `${url.pathname}${url.search}`,
      method,
      headers: Object.fromEntries(headers),
      agent: false,
      servername: url.hostname,
      rejectUnauthorized: true,
      checkServerIdentity: (_hostname: string, certificate: Parameters<typeof checkServerIdentity>[1]) =>
        checkServerIdentity(url.hostname, certificate),
      signal: init.signal ?? undefined,
    };
    const outgoing = request(requestOptions, (incoming) => {
      const chunks: Uint8Array[] = [];
      let size = 0;
      incoming.on("data", (chunk: Uint8Array) => {
        size += chunk.byteLength;
        if (size > 70 * 1024) {
          incoming.destroy(new Error("CIMD response exceeded the transport limit."));
          return;
        }
        chunks.push(chunk);
      });
      incoming.on("error", fail);
      incoming.on("end", () => {
        if (settled) return;
        settled = true;
        const responseHeaders = new Headers();
        for (const [name, value] of Object.entries(incoming.headers)) {
          if (value !== undefined) responseHeaders.set(name, Array.isArray(value) ? value.join(", ") : value);
        }
        const status = incoming.statusCode ?? 502;
        try {
          assertCimdResponseStatus(status);
        } catch (error) {
          settled = true;
          reject(error);
          return;
        }
        const body = method === "HEAD" || status === 204 || status === 304
          ? null
          : concatenateCimdResponseBody(chunks);
        resolve(new Response(body, { status, statusText: incoming.statusMessage, headers: responseHeaders }));
      });
    });
    outgoing.on("error", fail);
    outgoing.end();
  });
}
