import { request as http } from "node:http";
import { request as https } from "node:https";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";
import { pinnedRequestOptions, type PublicAddress } from "./public-page";

export interface BrowserHttpResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

const IGNORED_FULFILL_HEADERS = new Set([
  "set-cookie",
  "set-cookie2",
  "connection",
  "transfer-encoding",
  "content-length",
  "content-encoding",
  "keep-alive",
  "proxy-authenticate",
  "upgrade",
  "alt-svc",
  "nel",
  "report-to",
  "x-frame-options",
  "strict-transport-security",
]);

/**
 * Decode common HTTP transfer/content encodings with a strict upper byte limit
 * so route.fulfill receives plain uncompressed bytes matching removed headers.
 */
export function decodeHttpEncoding(raw: Buffer, encodingHeader: string | undefined, maxOutputLength: number): Buffer {
  const enc = (encodingHeader ?? "").split(",")[0]?.trim().toLowerCase();
  if (!enc || enc === "identity" || raw.length === 0) return raw;
  try {
    if (enc === "gzip" || enc === "x-gzip") {
      return gunzipSync(raw, { maxOutputLength });
    }
    if (enc === "deflate") {
      return inflateSync(raw, { maxOutputLength });
    }
    if (enc === "br") {
      return brotliDecompressSync(raw, { maxOutputLength });
    }
  } catch (err) {
    if (err instanceof RangeError || (err instanceof Error && "code" in err && err.code === "ERR_BUFFER_TOO_LARGE")) {
      throw new Error("response_limit");
    }
  }
  return raw;
}

export function readBrowserResponse(
  url: URL, address: PublicAddress, signal: AbortSignal, method: "GET" | "HEAD", bytesLimit: number,
): Promise<BrowserHttpResponse> {
  return new Promise((resolve, reject) => {
    const send = url.protocol === "https:" ? https : http;
    const outgoing = send({
      ...pinnedRequestOptions(url, address, signal, method),
      headers: {
        Host: url.host, Accept: "*/*", "Accept-Encoding": "identity", "User-Agent": "PreReleaseSiteAuditor/1.0",
      },
    }, (response) => {
      const status = response.statusCode ?? 502;
      const headers: Record<string, string> = {};
      for (const [key, value] of Object.entries(response.headers)) {
        const lowerKey = key.toLowerCase();
        if (IGNORED_FULFILL_HEADERS.has(lowerKey) || !value) continue;
        const joined = (Array.isArray(value) ? value.join(", ") : value).replace(/[\r\n]+/g, " ").trim();
        if (!joined || /[^\x20-\x7e\xa0-\xff]/.test(joined)) continue;
        headers[lowerKey] = joined;
      }
      const encoding = typeof response.headers["content-encoding"] === "string"
        ? response.headers["content-encoding"]
        : Array.isArray(response.headers["content-encoding"])
          ? response.headers["content-encoding"][0]
          : undefined;
      if (method === "HEAD" || (status >= 300 && status < 400)) {
        resolve({ status, headers, body: Buffer.alloc(0) });
        response.destroy();
        return;
      }
      let bytes = 0;
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > bytesLimit) {
          reject(new Error("response_limit"));
          response.destroy();
          return;
        }
        chunks.push(chunk);
      });
      response.once("end", () => {
        try {
          const decoded = decodeHttpEncoding(Buffer.concat(chunks), encoding, bytesLimit);
          resolve({ status, headers, body: decoded });
        } catch (err) {
          reject(err);
        }
      });
      response.once("error", reject);
      response.once("aborted", () => reject(new Error("response_aborted")));
    });
    outgoing.once("error", reject);
    outgoing.end();
  });
}
